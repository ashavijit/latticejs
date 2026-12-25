import { Application, Module } from "@latticejs/core"
import { string, uuid } from "@latticejs/data"
import { asyncApiDocument, defineQueue, EventsModule, event, QueuesModule } from "@latticejs/events"
import { defineSocket, HttpModule } from "@latticejs/http"
import { describe, expect, it } from "vitest"

describe("AsyncAPI 3.0 generation", () => {
  it("assembles channels, operations, and schemas from events, queues, and WebSockets", async () => {
    const OrderPlaced = event("OrderPlaced", { orderId: uuid(), currency: string() })
    const SendReceipt = defineQueue("send-receipt", { orderId: uuid(), email: string() })
    const OrderSocket = defineSocket({ path: "/ws/orders" })

    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({ health: false, sockets: [OrderSocket] }),
        EventsModule.forRoot({ events: [OrderPlaced] }),
        QueuesModule.forRoot({
          queues: [SendReceipt],
          workers: [{ queue: SendReceipt, handle: async () => undefined }],
        }),
      ],
    })
    class AppModule {}

    const { graph } = await Application.inspect(AppModule)
    const doc = asyncApiDocument(graph)

    expect(doc).toBeDefined()
    expect(doc?.asyncapi).toBe("3.0.0")
    expect(Object.keys(doc?.channels ?? {})).toContain("event_OrderPlaced")
    expect(Object.keys(doc?.channels ?? {})).toContain("queue_send-receipt")
    expect(Object.keys(doc?.channels ?? {})).toContain("ws__ws_orders")
    expect(doc?.components.schemas["OrderPlaced"]).toBeDefined()
    expect(doc?.components.schemas["queue:send-receipt"]).toBeDefined()
  })
})
