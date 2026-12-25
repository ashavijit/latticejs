import { dto, integer, string, uuid } from "latticejs-data"
import { defineQueue, event } from "latticejs-events"

export const CreateOrderDto = dto(
  {
    customerEmail: string().min(3),
    sku: string().min(1),
    quantity: integer().min(1),
    amountCents: integer().min(1),
    cardToken: string().min(1),
    failAfterWrite: string().optional(),
  },
  { name: "CreateOrder" },
)

export const OrderParamsDto = dto({ id: uuid() }, { name: "OrderParams" })

export const OrderDto = dto(
  {
    id: uuid(),
    customerEmail: string(),
    sku: string(),
    quantity: integer(),
    amountCents: integer(),
    status: string(),
  },
  { name: "Order" },
)

export const OrderStatsDto = dto(
  {
    skuStock: integer(),
    chargedCount: integer(),
    refundedCount: integer(),
    receiptsSent: integer(),
    liveBroadcasts: integer(),
  },
  { name: "OrderStats" },
)

export const SettlementInputDto = dto(
  {
    orderId: uuid(),
    tenant: string().min(1),
    grossCents: integer().min(1),
  },
  { name: "SettlementInput" },
)

export const SettlementDto = dto(
  {
    settlementId: string(),
    orderId: uuid(),
    tenant: string(),
    feeCents: integer(),
    netCents: integer(),
  },
  { name: "Settlement" },
)

export const OutboxEntryDto = dto(
  {
    id: string(),
    topic: string(),
  },
  { name: "OutboxEntry" },
)

export const DeliveryDto = dto(
  {
    eventType: string(),
    orderId: uuid(),
    at: string(),
  },
  { name: "Delivery" },
)

export const OrderPlaced = event("OrderPlaced", {
  orderId: uuid(),
  customerEmail: string(),
  sku: string(),
  quantity: integer(),
  amountCents: integer(),
  cardToken: string(),
})

export const OrderFulfilled = event("OrderFulfilled", {
  orderId: uuid(),
  shipmentId: string(),
})

export const OrderCompensated = event("OrderCompensated", {
  orderId: uuid(),
  reason: string(),
})

export const SettlementScheduled = event("SettlementScheduled", {
  orderId: uuid(),
  tenant: string(),
  netCents: integer(),
})

export const SendReceiptQueue = defineQueue("send-receipt", {
  orderId: uuid(),
  email: string(),
  amountCents: integer(),
})

export const WebhookDispatchQueue = defineQueue("webhook-dispatch", {
  eventType: string(),
  orderId: uuid(),
})
