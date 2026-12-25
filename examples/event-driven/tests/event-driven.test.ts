import { runDoctor } from "@latticejs/devtools"
import { asyncApiDocument } from "@latticejs/events"
import { createTestServer, type TestServer } from "@latticejs/http"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppModule } from "../src/app.module.js"
import { ORDERS_STORE, OrdersService } from "../src/orders.service.js"

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

describe("examples/event-driven", () => {
  it("runs transactional outbox -> saga workflow -> job queue -> WebSocket notifications", async () => {
    const server = await createTestServer(AppModule)
    servers.push(server)

    expect(runDoctor(server.app.graph).filter((f) => f.severity === "warning")).toEqual([])
    const asyncDoc = asyncApiDocument(server.app.graph)
    expect(asyncDoc?.asyncapi).toBe("3.0.0")
    expect(asyncDoc?.channels["event_OrderPlaced"]).toBeDefined()
    expect(asyncDoc?.channels["queue_send-receipt"]).toBeDefined()
    expect(asyncDoc?.channels["ws__ws_orders"]).toBeDefined()

    const wsUrl = `${server.url.replace(/^http/, "ws")}/ws/orders`
    const ws = new WebSocket(wsUrl)
    const wsMessages: Record<string, unknown>[] = []
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true })
      ws.addEventListener("error", (e) => reject(e), { once: true })
    })
    ws.addEventListener("message", (event) => {
      wsMessages.push(JSON.parse(String(event.data)) as Record<string, unknown>)
    })

    const ledger = await server.app.resolve(ORDERS_STORE)
    const orders = await server.app.resolve(OrdersService)

    // 1. Happy path: order commits with outbox row -> saga fulfills -> receipt queued -> WS push
    const okRes = await server.fetch("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerEmail: "buyer@example.com",
        sku: "sku-pro",
        quantity: 2,
        amountCents: 4900,
        cardToken: "tok_valid",
      }),
    })
    expect(okRes.status).toBe(201)
    const okOrder = (await okRes.json()) as { id: string }

    await vi.waitFor(() => {
      expect(ledger.charged.has(okOrder.id)).toBe(true)
      expect(ledger.receiptsSent).toContain(`${okOrder.id}:buyer@example.com`)
      expect(
        wsMessages.some((m) => m["event"] === "OrderFulfilled" && m["orderId"] === okOrder.id),
      ).toBe(true)
    })
    expect(ledger.inventory.get("sku-pro")).toBe(8)

    // 2. Rollback path: aborting transaction rolls back both order and outbox row
    const failRes = await server.fetch("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerEmail: "rollback@example.com",
        sku: "sku-pro",
        quantity: 1,
        amountCents: 1000,
        cardToken: "tok_valid",
        failAfterWrite: "abort",
      }),
    })
    expect(failRes.status).toBe(500)
    expect(await orders.pendingOutbox()).toHaveLength(0)
    expect(ledger.inventory.get("sku-pro")).toBe(8)

    // 3. Saga compensation path: declined card triggers reserve-inventory compensation
    const declineRes = await server.fetch("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerEmail: "declined@example.com",
        sku: "sku-pro",
        quantity: 3,
        amountCents: 3000,
        cardToken: "decline",
      }),
    })
    expect(declineRes.status).toBe(201)
    const declined = (await declineRes.json()) as { id: string }

    await vi.waitFor(async () => {
      const updated = await orders.findById(declined.id)
      expect(updated?.status).toBe("compensated")
      expect(
        wsMessages.some((m) => m["event"] === "OrderCompensated" && m["orderId"] === declined.id),
      ).toBe(true)
    })
    expect(ledger.inventory.get("sku-pro")).toBe(8)

    ws.close()
  })
})
