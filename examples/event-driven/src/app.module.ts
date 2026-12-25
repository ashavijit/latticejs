import { Module } from "latticejs-core"
import { DatabaseModule } from "latticejs-data"
import { EventsModule, QueuesModule, WorkflowsModule } from "latticejs-events"
import { HttpModule } from "latticejs-http"
import {
  AuditSocket,
  BillingModule,
  InvoiceSettlementWorkflow,
  NotificationsModule,
} from "./billing.module.js"
import {
  OrderCompensated,
  OrderFulfilled,
  OrderPlaced,
  SendReceiptQueue,
  SettlementScheduled,
  WebhookDispatchQueue,
} from "./contracts.js"
import { OrdersController } from "./orders.controller.js"
import {
  createOrderFulfillmentWorkflow,
  createOrdersLedger,
  ORDERS_STORE,
  OrderProjectionHandlers,
  OrdersService,
  OrdersSocket,
} from "./orders.service.js"

const ledger = createOrdersLedger()
const OrderFulfillmentWorkflow = createOrderFulfillmentWorkflow(ledger)

@Module({
  name: "orders",
  providers: [{ provide: ORDERS_STORE, useValue: ledger }, OrdersService, OrderProjectionHandlers],
  controllers: [OrdersController],
  exports: [ORDERS_STORE, OrdersService],
})
export class OrdersModule {}

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot(),
    EventsModule.forRoot({
      events: [OrderPlaced, OrderFulfilled, OrderCompensated, SettlementScheduled],
    }),
    QueuesModule.forRoot({
      pollMs: 15,
      workers: [
        {
          queue: SendReceiptQueue,
          concurrency: 2,
          handle: async ({ payload }) => {
            ledger.receiptsSent.push(`${payload.orderId}:${payload.email}`)
          },
        },
        {
          queue: WebhookDispatchQueue,
          concurrency: 4,
          handle: async ({ payload }) => {
            ledger.liveMessages.push(`webhook:${payload.eventType}:${payload.orderId}`)
          },
        },
      ],
    }),
    WorkflowsModule.forRoot({
      workflows: [OrderFulfillmentWorkflow, InvoiceSettlementWorkflow],
    }),
    HttpModule.forRoot({
      port: 3002,
      sockets: [OrdersSocket, AuditSocket],
      openapi: {
        path: "/openapi.json",
        info: { title: "LatticeJS Event-Driven Orders", version: "0.1.0" },
      },
    }),
    OrdersModule,
    BillingModule,
    NotificationsModule,
  ],
})
export class AppModule {}
