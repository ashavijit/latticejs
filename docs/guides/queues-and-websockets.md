# Job Queues & WebSockets

`latticejs-events` provides durable, concurrency-bounded background worker queues (`QueuesModule` + `JobQueue`), while `latticejs-http` includes a zero-dependency RFC 6455 WebSocket server (`defineSocket` + `SocketServer`) multiplexed on the exact same HTTP port. Both publish graph nodes that `lattice graph` and `asyncApiDocument()` export automatically.

## Background Job Queues (`defineQueue`, `defineWorker`, `QueuesModule`)

Declare typed job contracts with `defineQueue(name, dtoShape)` and type-inferred workers with `defineWorker({ queue, concurrency, retry, handle })`:

```ts
import { Module } from "latticejs-core"
import { integer, string, uuid } from "latticejs-data"
import { defineQueue, defineWorker, JOB_QUEUE, type JobQueue, QueuesModule } from "latticejs-events"

export const SendReceiptQueue = defineQueue("send-receipt", {
  orderId: uuid(),
  email: string(),
  amountCents: integer(),
})

const receiptWorker = defineWorker({
  queue: SendReceiptQueue,
  concurrency: 4,
  retry: { attempts: 3, delayMs: (attempt) => Math.min(5_000, 250 * 2 ** (attempt - 1)) },
  async handle({ payload, jobId, attempt, correlation }) {
    console.log(`[attempt ${attempt}] emailing receipt ${jobId} to ${payload.email}`, {
      requestId: correlation?.requestId,
    })
    await deliverEmail(payload.email, payload.orderId, payload.amountCents)
  },
})

@Module({
  name: "app",
  imports: [
    QueuesModule.forRoot({
      pollMs: 50,
      leaseMs: 60_000,
      shutdownTimeoutMs: 15_000,
      workers: [receiptWorker],
    }),
  ],
})
export class AppModule {}
```

### Enqueuing & Deduplicating Jobs

Inject `JOB_QUEUE` (`JobQueue`) anywhere inside services:

```ts
await jobQueue.enqueue(
  SendReceiptQueue,
  { orderId, email, amountCents: 4900 },
  {
    idempotencyKey: `receipt:${orderId}`, // Prevents duplicate enqueue
    delayMs: 5_000,                       // Optional future execution timestamp
  },
)
```

### Lease Recovery & Graceful Drain

1. **Visibility Leases (`leaseMs`):** When a worker claims a queued job, it locks a time-bounded lease (`default: 60_000ms`). If a container crashes mid-job without acknowledging completion, stale leases automatically become eligible for recovery via `recoverStaleJobs()`.
2. **Dead-Letter Isolation:** Jobs exceeding `retry.attempts` mark `"dead"` without stalling concurrent workers.
3. **Clean Shutdown:** During `onApplicationShutdown`, `JobQueue.stop()` halts polling immediately and waits up to `shutdownTimeoutMs` (`30_000ms` default) for active job promises to resolve.

## RFC 6455 WebSockets (`defineSocket` & `SocketServer`)

LatticeJS implements RFC 6455 handshake negotiation, binary/text frame parsing, close-frame handshakes, origin protection (`allowedOrigins`), and room broadcasting natively in `packages/http/src/websocket/` without adding `ws` or `socket.io`.

```ts
import { defineSocket, HttpModule, SOCKETS, type SocketServer } from "latticejs-http"

export const OrdersSocket = defineSocket({
  path: "/ws/orders",
  allowedOrigins: ["https://app.example.com"],
  maxMessageBytes: 256 * 1024, // Protect against oversized frame floods (default 1 MiB)
  authorize: async ({ query, headers }) => {
    const token = query["token"] ?? headers["authorization"]
    return Boolean(token)
  },
  onConnect: (socket, { logger }) => {
    socket.join("orders")
    socket.send(JSON.stringify({ type: "connected", rooms: ["orders"] }))
    logger.info("Client joined orders room")
  },
  onMessage: (socket, data, { hub }) => {
    const text = Buffer.isBuffer(data) ? data.toString("utf8") : data
    hub.to("orders").send(JSON.stringify({ type: "echo", payload: text }))
  },
})
```

### Registering Sockets & Broadcasting from Services

Pass sockets directly into `HttpModule.forRoot({ sockets: [OrdersSocket] })` and inject `SOCKETS` (`SocketServer`) wherever domain events or controllers need server-initiated pushes:

```ts
import { Injectable } from "latticejs-core"
import { OnEvent } from "latticejs-events"
import { SOCKETS, type SocketServer } from "latticejs-http"

@Injectable({ deps: [SOCKETS] })
export class SocketBroadcaster {
  constructor(private readonly sockets: SocketServer) {}

  @OnEvent(OrderFulfilled)
  onFulfilled(evt: ReturnType<typeof OrderFulfilled>) {
    this.sockets
      .hub("/ws/orders")
      .to("orders")
      .send(JSON.stringify({ event: "OrderFulfilled", orderId: evt.payload.orderId }))
  }
}
```

### Cross-Site WebSocket Hijacking (CSWSH) Defense

Always configure `allowedOrigins` and an `authorize()` check in production `defineSocket()` definitions. Rejections during `authorize()` return HTTP `401 Unauthorized` cleanly before upgrading the TCP stream to RFC 6455.

### Scaling Queues & WebSockets Across Replicas

- **Multi-pod job queues:** Pass a shared PostgreSQL repository (`new PostgresRepository<JobRecord>(db, "lattice_jobs")`) into `QueuesModule.forRoot({ repository })` so multiple containers compete safely over `leaseMs` visibility leases without executing duplicate jobs.
- **Multi-pod WebSockets:** Local `SocketServer.hub("/ws/orders").to("orders").send(...)` broadcasts only to connections terminated on the current pod. To broadcast globally across pods, subscribe every instance to domain events through `RedisEventBridge` or `NatsEventBridge`, triggering local `hub.to(room).send(...)` whenever remote pods receive the broadcasted domain event.
- **Handling client disconnects (`onClose`):** Clean up per-connection presence or typing indicators inside `onClose(socket, code, reason)` so memory remains bounded under rapid mobile reconnect storms.

### Complete End-to-End Integration Test for Queues & Sockets

Verify background job workers and WebSocket push notifications together inside one Vitest test using `createTestServer(AppModule)`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest"
import { createTestServer, type TestServer } from "latticejs-http"
import { JOB_QUEUE, type JobQueue } from "latticejs-events"
import { AppModule } from "../src/app.module.js"
import { SendReceiptQueue } from "../src/contracts.js"

const servers: TestServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

describe("Queues and WebSockets", () => {
  it("delivers WebSocket notifications and processes background jobs concurrently", async () => {
    const server = await createTestServer(AppModule)
    servers.push(server)

    const ws = new WebSocket(`${server.url.replace(/^http/, "ws")}/ws/orders?token=dev-secret`)
    const received: string[] = []
    await new Promise<void>((resolve) => ws.addEventListener("open", () => resolve(), { once: true }))
    ws.addEventListener("message", (ev) => received.push(String(ev.data)))

    const queue = await server.app.resolve(JOB_QUEUE)
    await queue.enqueue(SendReceiptQueue, {
      orderId: crypto.randomUUID(),
      email: "user@acme.test",
      amountCents: 2500,
    })

    await vi.waitFor(() => expect(received.length).toBeGreaterThan(0))
    ws.close()
  })
})
```

Notice `createTestServer` automatically closes open WebSocket hubs and stops polling queues inside `server.close()`, keeping tests leak-free and repeatable under parallel Vitest runs.

## Related Reading

- [OpenAPI 3.1 & AsyncAPI 3.0](/docs/guides/openapi-and-asyncapi) — How queues and `/ws/*` channels automatically appear in `asyncApiDocument()`.
- [API Reference: `latticejs-events`](/docs/packages/events) — Full signatures for `JobQueue`, `WorkerOptions`, and `EnqueueOptions`.
- [API Reference: `latticejs-http`](/docs/packages/http) — `SocketDefinitionOptions`, `SocketHub`, and `WebSocketConnection` reference.
