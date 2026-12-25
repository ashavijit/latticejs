import { dto, integer, string, uuid } from "@latticejs/data"
import { defineQueue, event } from "@latticejs/events"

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

export const SendReceiptQueue = defineQueue("send-receipt", {
  orderId: uuid(),
  email: string(),
  amountCents: integer(),
})
