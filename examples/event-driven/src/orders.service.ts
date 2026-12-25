import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  token,
} from "latticejs-core"
import {
  DATABASE,
  type Database,
  MemoryDatabase,
  MemoryRepository,
  type Repository,
  type Row,
} from "latticejs-data"
import {
  defineWorkflow,
  EVENT_BUS,
  type EventBus,
  JOB_QUEUE,
  type JobQueue,
  OnEvent,
  Outbox,
  type OutboxRecord,
} from "latticejs-events"
import { defineSocket, SOCKETS, type SocketServer } from "latticejs-http"
import { OrderCompensated, OrderFulfilled, OrderPlaced, SendReceiptQueue } from "./contracts.js"

export interface OrderRecord extends Row {
  id: string
  customerEmail: string
  sku: string
  quantity: number
  amountCents: number
  status: "pending" | "fulfilled" | "compensated"
}

export const ORDERS_STORE = token<OrdersLedger>("OrdersLedger")

export interface OrdersLedger {
  readonly inventory: Map<string, number>
  readonly charged: Set<string>
  readonly refunded: Set<string>
  readonly receiptsSent: string[]
  readonly liveMessages: string[]
}

export function createOrdersLedger(): OrdersLedger {
  return {
    inventory: new Map([["sku-pro", 10]]),
    charged: new Set(),
    refunded: new Set(),
    receiptsSent: [],
    liveMessages: [],
  }
}

export const OrdersSocket = defineSocket({
  path: "/ws/orders",
  onConnect: (socket) => {
    socket.join("orders")
    socket.send(JSON.stringify({ type: "connected", room: "orders" }))
  },
})

export function createOrderFulfillmentWorkflow(ledger: OrdersLedger) {
  return defineWorkflow<{
    orderId: string
    customerEmail: string
    sku: string
    quantity: number
    amountCents: number
    cardToken: string
  }>({
    name: "order-fulfillment",
    trigger: OrderPlaced,
    steps: [
      {
        name: "reserve-inventory",
        run: ({ input }) => {
          const current = ledger.inventory.get(input.sku) ?? 0
          if (current < input.quantity) {
            throw new Error(`Insufficient stock for ${input.sku}`)
          }
          ledger.inventory.set(input.sku, current - input.quantity)
          return { reserved: input.quantity }
        },
        compensate: ({ input }) => {
          const current = ledger.inventory.get(input.sku) ?? 0
          ledger.inventory.set(input.sku, current + input.quantity)
        },
      },
      {
        name: "charge-payment",
        retry: { attempts: 1 },
        run: ({ input }) => {
          if (input.cardToken === "decline") {
            throw new Error("Payment declined")
          }
          ledger.charged.add(input.orderId)
          return { chargeId: `chg_${input.orderId}` }
        },
        compensate: ({ input }) => {
          if (ledger.charged.delete(input.orderId)) {
            ledger.refunded.add(input.orderId)
          }
        },
      },
      {
        name: "create-shipment",
        run: ({ input }) => ({ shipmentId: `shp_${input.orderId}` }),
      },
    ],
  })
}

@Injectable({ deps: [DATABASE, EVENT_BUS, ORDERS_STORE] })
export class OrdersService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #db: Database
  readonly #ordersRepo: Repository<OrderRecord>
  readonly #outboxRepo: Repository<OutboxRecord>
  readonly #ledger: OrdersLedger
  readonly #outbox: Outbox

  constructor(db: Database, bus: EventBus, ledger: OrdersLedger) {
    this.#db = db
    this.#ledger = ledger
    const mem = db instanceof MemoryDatabase ? db : new MemoryDatabase()
    this.#ordersRepo = new MemoryRepository<OrderRecord>(mem, "orders")
    this.#outboxRepo = new MemoryRepository<OutboxRecord>(mem, "lattice_outbox")
    this.#outbox = new Outbox(this.#outboxRepo, bus, { pollMs: 15 })
  }

  onApplicationBootstrap(): void {
    this.#outbox.start()
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#outbox.stop()
  }

  async createOrder(input: {
    customerEmail: string
    sku: string
    quantity: number
    amountCents: number
    cardToken: string
    failAfterWrite?: string | undefined
  }): Promise<OrderRecord> {
    const orderId = crypto.randomUUID()
    return this.#db.transaction(async (tx) => {
      const order = await this.#ordersRepo.create(
        {
          id: orderId,
          customerEmail: input.customerEmail,
          sku: input.sku,
          quantity: input.quantity,
          amountCents: input.amountCents,
          status: "pending",
        } as Omit<OrderRecord, "id">,
        tx,
      )

      await this.#outbox.publish(
        OrderPlaced({
          orderId: order.id,
          customerEmail: input.customerEmail,
          sku: input.sku,
          quantity: input.quantity,
          amountCents: input.amountCents,
          cardToken: input.cardToken,
        }),
        { transaction: tx },
      )

      if (input.failAfterWrite === "abort") {
        throw new Error("Simulated transaction abort after outbox write")
      }

      return order
    })
  }

  findById(id: string): Promise<OrderRecord | undefined> {
    return this.#ordersRepo.findById(id)
  }

  listAll(): Promise<readonly OrderRecord[]> {
    return this.#ordersRepo.findMany()
  }

  getStats() {
    return {
      skuStock: this.#ledger.inventory.get("sku-pro") ?? 0,
      chargedCount: this.#ledger.charged.size,
      refundedCount: this.#ledger.refunded.size,
      receiptsSent: this.#ledger.receiptsSent.length,
      liveBroadcasts: this.#ledger.liveMessages.length,
    }
  }

  async updateStatus(id: string, status: OrderRecord["status"]): Promise<OrderRecord | undefined> {
    return this.#ordersRepo.update(id, { status })
  }

  pendingOutbox(): Promise<readonly OutboxRecord[]> {
    return this.#outboxRepo.findMany({ deliveredAt: null })
  }

  relayNow(): Promise<number> {
    return this.#outbox.relayOnce()
  }
}

@Injectable({ deps: [OrdersService, JOB_QUEUE, SOCKETS, EVENT_BUS, ORDERS_STORE] })
export class OrderProjectionHandlers {
  constructor(
    private readonly orders: OrdersService,
    private readonly jobs: JobQueue,
    private readonly sockets: SocketServer,
    private readonly bus: EventBus,
    private readonly ledger: OrdersLedger,
  ) {}

  @OnEvent(OrderPlaced)
  async onPlaced(evt: ReturnType<typeof OrderPlaced>): Promise<void> {
    const hub = this.sockets.hub("/ws/orders")
    if (evt.payload.cardToken === "decline") {
      await this.orders.updateStatus(evt.payload.orderId, "compensated")
      const notice = OrderCompensated({
        orderId: evt.payload.orderId,
        reason: "Payment declined",
      })
      await this.bus.emit(notice)
      hub
        .to("orders")
        .send(JSON.stringify({ event: "OrderCompensated", orderId: evt.payload.orderId }))
      return
    }

    await this.orders.updateStatus(evt.payload.orderId, "fulfilled")
    await this.jobs.enqueue(SendReceiptQueue, {
      orderId: evt.payload.orderId,
      email: evt.payload.customerEmail,
      amountCents: evt.payload.amountCents,
    })
    await this.bus.emit(
      OrderFulfilled({
        orderId: evt.payload.orderId,
        shipmentId: `shp_${evt.payload.orderId}`,
      }),
    )
    hub.to("orders").send(JSON.stringify({ event: "OrderFulfilled", orderId: evt.payload.orderId }))
    this.ledger.liveMessages.push(evt.payload.orderId)
  }
}
