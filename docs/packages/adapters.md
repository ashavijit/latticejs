# Official Adapters & Meta-Package

Core LatticeJS packages never bundle database drivers, message broker clients, or third-party HTTP servers. Infrastructure integrations live in `latticejs-adapter-*` packages that depend downward on the canonical packages (`core`, `http`, `data`, `events`) — never the reverse.

**Version:** `0.1.0` · **License:** MIT

---

## Umbrella package: `latticejs`

For convenience, install `latticejs` (`0.1.0`) to get `latticejs-core`, `latticejs-http`, and `latticejs-data` locked together:

```ts
import { Application, Module, http, data } from "latticejs"
```

---

## HTTP Server Adapters (`latticejs-http`)

Every HTTP adapter implements `HttpAdapter` so routing, Radix matching, contracts, tenancy, middleware stages, and health probes behave identically across engines.

### `latticejs-adapter-fastify`

Runs the Lattice request pipeline on Fastify v5 with WebSocket `onUpgrade` support.

```ts
import { FastifyHttpAdapter } from "latticejs-adapter-fastify"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new FastifyHttpAdapter({ trustProxy: true }),
})
```

### `latticejs-adapter-express`

Runs the Lattice pipeline behind Express, making it straightforward to mount existing Express middleware or embed Lattice routes incrementally.

```ts
import { ExpressHttpAdapter } from "latticejs-adapter-express"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new ExpressHttpAdapter({ trustProxy: true }),
})
```

### `latticejs-adapter-bun`

Targets `Bun.serve()` natively using Web standard `Request` and `Response` objects with zero Node HTTP emulation overhead (also supports injecting a custom `serve` implementation for tests).

```ts
import { BunHttpAdapter } from "latticejs-adapter-bun"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new BunHttpAdapter(),
})
```

---

## Data & Cache Adapters (`latticejs-data`)

### `latticejs-adapter-postgres`

`pg`-backed `Database` driver implementing LatticeJS savepoint transactions, `statement_timeout`, and a quoted-identifier CRUD repository (`PostgresDatabase`, `PostgresRepository`, `quoteIdentifier`).

```ts
import { PostgresDatabase } from "latticejs-adapter-postgres"
import { DatabaseModule } from "latticejs-data"

DatabaseModule.forRoot({
  adapter: new PostgresDatabase({ connectionString: process.env["PG_URL"]! }),
})
```

Exports: `PostgresDatabase`, `PostgresRepository`, `quoteIdentifier`, `type PostgresDatabaseOptions`, `type SqlExecutor`.

### `latticejs-adapter-redis`

Zero-dependency RESP protocol client providing a stampede-safe cache backend (`RedisCacheAdapter`), cost-aware Lua rate-limit store (`RedisRateLimitStore`), and pub/sub event bridge (`RedisEventBridge`).

```ts
import { RedisCacheAdapter, RedisRateLimitStore } from "latticejs-adapter-redis"
import { CacheModule } from "latticejs-data"

CacheModule.forRoot({
  adapter: new RedisCacheAdapter({ url: process.env["REDIS_URL"] }),
})
```

Exports: `RedisClient`, `RedisCacheAdapter`, `RedisRateLimitStore`, `RedisEventBridge`, `RespDecoder`, `RespError`, `encodeCommand`.

---

## Messaging & Event Adapters (`latticejs-events`)

Cross-instance event bridges plug into the in-process `EventBus` so producers and consumers keep the exact same contract validation, retry policies, and dead-letter handling.

### `latticejs-adapter-nats`

Zero-dependency NATS text-protocol client (`NatsClient`, `NatsEventBridge`) plus durable stream persistence via NATS JetStream (`JetStreamClient`, `JetStreamEventBridge`).

```ts
import { NatsClient, NatsEventBridge } from "latticejs-adapter-nats"

const client = new NatsClient({ url: process.env["NATS_URL"] })
const bridge = new NatsEventBridge({ client, bus })
await bridge.start()
```

For JetStream persistence, use `JetStreamClient` and `JetStreamEventBridge` with stream and consumer configuration (`JetStreamStreamConfig`, `JetStreamConsumerConfig`).

### `latticejs-adapter-kafka`

Topic event bridge and outbox relay with KafkaJS compatibility (`KafkaEventBridge`, `createKafkaJsTransport`). Accepts any `KafkaTransport` or wraps a standard `KafkaJsClientLike` producer/consumer pair.

```ts
import { KafkaEventBridge, createKafkaJsTransport } from "latticejs-adapter-kafka"
```

### `latticejs-adapter-sqs`

Queue-backed event delivery over AWS SQS (`SqsEventBridge`) with a lightweight HTTP client (`HttpSqsClient`) supporting AWS SQS endpoints and LocalStack.

```ts
import { HttpSqsClient, SqsEventBridge } from "latticejs-adapter-sqs"
```

---

## Summary matrix

| Package | Target | Key exports |
| --- | --- | --- |
| `latticejs-adapter-bun` | `latticejs-http` | `BunHttpAdapter`, `BunAdapterOptions` |
| `latticejs-adapter-express` | `latticejs-http` | `ExpressHttpAdapter`, `ExpressAdapterOptions` |
| `latticejs-adapter-fastify` | `latticejs-http` | `FastifyHttpAdapter`, `FastifyAdapterOptions` |
| `latticejs-adapter-postgres` | `latticejs-data` | `PostgresDatabase`, `PostgresRepository`, `quoteIdentifier` |
| `latticejs-adapter-redis` | `latticejs-data`, `latticejs-events` | `RedisClient`, `RedisCacheAdapter`, `RedisRateLimitStore`, `RedisEventBridge` |
| `latticejs-adapter-nats` | `latticejs-events` | `NatsClient`, `NatsEventBridge`, `JetStreamClient`, `JetStreamEventBridge` |
| `latticejs-adapter-kafka` | `latticejs-events` | `KafkaEventBridge`, `createKafkaJsTransport` |
| `latticejs-adapter-sqs` | `latticejs-events` | `SqsEventBridge`, `HttpSqsClient` |
