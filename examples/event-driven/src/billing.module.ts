import { defineService, Injectable, Module, Scope, tenantProvider, token } from "latticejs-core"
import { array } from "latticejs-data"
import {
  defineWorkflow,
  EVENT_BUS,
  type EventBus,
  JOB_QUEUE,
  type JobQueue,
  OnEvent,
} from "latticejs-events"
import { Contract, type ContractContext, Controller, defineSocket, Get, Post } from "latticejs-http"
import {
  DeliveryDto,
  OrderCompensated,
  OrderFulfilled,
  SettlementDto,
  SettlementInputDto,
  SettlementScheduled,
  WebhookDispatchQueue,
} from "./contracts.js"

export const FEE_POLICY = token<{ feeBps: number; tier: string }>("FeePolicy")

const StandardFeePolicy = defineService({
  name: "StandardFeePolicy",
  factory: () => ({ feeBps: 290, tier: "standard" }),
})

const VipFeePolicy = defineService({
  name: "VipFeePolicy",
  factory: () => ({ feeBps: 140, tier: "vip" }),
})

const FeePolicy = tenantProvider({
  provide: FEE_POLICY,
  byTenant: { vip: VipFeePolicy },
  fallback: StandardFeePolicy,
})

export const AuditSocket = defineSocket({
  path: "/ws/audit",
  onConnect: (socket) => {
    socket.join("audit")
    socket.send(JSON.stringify({ type: "audit-connected" }))
  },
})

export const InvoiceSettlementWorkflow = defineWorkflow<{
  orderId: string
  grossCents: number
}>({
  name: "invoice-settlement",
  trigger: SettlementScheduled,
  steps: [
    {
      name: "verify-ledger-balance",
      run: ({ input }) => ({ verified: input.grossCents > 0 }),
    },
    {
      name: "compute-net-payout",
      run: ({ input }) => ({ payoutCents: Math.round(input.grossCents * 0.97) }),
      compensate: () => undefined,
    },
    {
      name: "record-clearing-batch",
      run: ({ input }) => ({ batchId: `clr_${input.orderId.slice(0, 8)}` }),
    },
  ],
})

@Injectable({ scope: Scope.Tenant, deps: [FEE_POLICY, EVENT_BUS] })
export class BillingService {
  readonly #records: Array<{
    settlementId: string
    orderId: string
    tenant: string
    feeCents: number
    netCents: number
  }> = []

  constructor(
    private readonly policy: { feeBps: number; tier: string },
    private readonly bus: EventBus,
  ) {}

  async settle(input: { orderId: string; tenant: string; grossCents: number }) {
    const feeCents = Math.round((input.grossCents * this.policy.feeBps) / 10_000)
    const netCents = Math.max(0, input.grossCents - feeCents)
    const entry = {
      settlementId: `stl_${crypto.randomUUID().slice(0, 8)}`,
      orderId: input.orderId,
      tenant: input.tenant,
      feeCents,
      netCents,
    }
    this.#records.push(entry)
    await this.bus.emit(
      SettlementScheduled({
        orderId: input.orderId,
        tenant: input.tenant,
        netCents,
      }),
    )
    return entry
  }

  ledger() {
    return this.#records
  }
}

@Controller("/payments", { scope: Scope.Request })
export class BillingController {
  static deps = [BillingService]

  constructor(private readonly billing: BillingService) {}

  @Get("/ledger")
  @Contract({ response: array(SettlementDto) })
  getLedger() {
    return this.billing.ledger()
  }

  @Post("/settle")
  @Contract({ body: SettlementInputDto, response: SettlementDto })
  settle(ctx: ContractContext<{ body: typeof SettlementInputDto }>) {
    return this.billing.settle(ctx.request.body)
  }
}

@Injectable({ deps: [JOB_QUEUE] })
export class NotificationSubscribers {
  readonly #deliveries: Array<{ eventType: string; orderId: string; at: string }> = []

  constructor(private readonly jobs: JobQueue) {}

  @OnEvent(OrderFulfilled)
  async onFulfilled(evt: ReturnType<typeof OrderFulfilled>): Promise<void> {
    this.#deliveries.push({
      eventType: "OrderFulfilled",
      orderId: evt.payload.orderId,
      at: new Date().toISOString(),
    })
    await this.jobs.enqueue(WebhookDispatchQueue, {
      eventType: "OrderFulfilled",
      orderId: evt.payload.orderId,
    })
  }

  @OnEvent(OrderCompensated)
  async onCompensated(evt: ReturnType<typeof OrderCompensated>): Promise<void> {
    this.#deliveries.push({
      eventType: "OrderCompensated",
      orderId: evt.payload.orderId,
      at: new Date().toISOString(),
    })
    await this.jobs.enqueue(WebhookDispatchQueue, {
      eventType: "OrderCompensated",
      orderId: evt.payload.orderId,
    })
  }

  @OnEvent(SettlementScheduled)
  onSettlement(evt: ReturnType<typeof SettlementScheduled>): void {
    this.#deliveries.push({
      eventType: "SettlementScheduled",
      orderId: evt.payload.orderId,
      at: new Date().toISOString(),
    })
  }

  deliveries() {
    return this.#deliveries
  }
}

@Controller("/notifications")
export class NotificationsController {
  static deps = [NotificationSubscribers]

  constructor(private readonly notifications: NotificationSubscribers) {}

  @Get("/deliveries")
  @Contract({ response: array(DeliveryDto) })
  list() {
    return this.notifications.deliveries()
  }
}

@Module({
  name: "billing",
  providers: [StandardFeePolicy, VipFeePolicy, FeePolicy, BillingService],
  controllers: [BillingController],
})
export class BillingModule {}

@Module({
  name: "notifications",
  providers: [NotificationSubscribers],
  controllers: [NotificationsController],
})
export class NotificationsModule {}
