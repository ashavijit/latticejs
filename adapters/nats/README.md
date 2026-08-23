# @latticejs/adapter-nats

Fans `@latticejs/events` out across application instances over core NATS — the same shape
as the Redis event bridge, over a different broker.

```ts
import { NatsEventBridge } from "@latticejs/adapter-nats"

const bridge = new NatsEventBridge(bus, { url: "nats://127.0.0.1:4222" })
await bridge.start()
```

Local emits are published to a shared subject; messages from other instances are re-emitted
into the local bus, where the normal retry/DLQ machinery applies. An origin stamp guarantees
an instance never re-processes its own publications.

## The client

`NatsClient` speaks the core-NATS text protocol directly (`INFO`/`CONNECT`, `PING`/`PONG`,
`PUB`/`SUB`/`MSG` with binary-safe payload framing) — the same spirit as the Redis adapter's
hand-rolled RESP client, and justified the same way: the protocol is small enough to own
completely. TLS via `natss://` or `tls: true`, user/password and token auth, reconnect with
exponential backoff that re-issues every subscription (core-NATS subscriptions are
connection-local).

## Delivery semantics — read this

Core NATS is **fire-and-forget**: an instance that is down while a message is published
never sees it. That is the correct trade for cache-invalidation-style fan-out. For events
that must survive an instance being down, publish through the `@latticejs/events` Outbox
and let the relay re-emit after restart.

## Non-goals

JetStream (persistence, acks, consumers) is a much larger protocol and is explicitly out of
scope — exactly as Redis Cluster is for the Redis adapter. If you need durable streams, run
the Outbox on your database or reach for a dedicated JetStream client.

## Testing

The suite runs against an in-process fake NATS server speaking the same wire protocol; when
`NATS_URL` is set (CI provides a `nats:2` service container) the identical tests run against
a genuine server.
