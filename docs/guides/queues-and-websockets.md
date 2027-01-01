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
  retry: { attempts: 3, backoffMs: 250, maxBackoffMs: 5_000 },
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

## Related Reading

- [OpenAPI 3.1 & AsyncAPI 3.0](/docs/guides/openapi-and-asyncapi) — How queues and `/ws/*` channels automatically appear in `asyncApiDocument()`.
- [API Reference: `latticejs-events`](/docs/packages/events) — Full signatures for `JobQueue`, `WorkerOptions`, and `EnqueueOptions`.
- [API Reference: `latticejs-http`](/docs/packages/http) — `SocketDefinitionOptions`, `SocketHub`, and `WebSocketConnection` reference.
