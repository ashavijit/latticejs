# Official Adapters

LatticeJS enforces a strict architectural separation between domain logic and infrastructure clients. Core packages (`latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`) never import database drivers, HTTP framework routers, or message broker SDKs directly. Instead, `latticejs-adapter-*` packages implement narrow runtime contracts and point strictly downward.

---

## Architecture Contract

Dependencies flow in one direction only, enforced in CI via `biome.json` package boundary rules:

```text
adapters/*  ──depends on──▶  packages/{http,data,events}  ──▶  packages/core (0 deps)
```

Because core never knows which driver sits underneath:
1. Unit tests run against zero-dependency in-memory drivers (`InMemoryRepository`, in-process `EventBus`, memory transactions) at full speed without Docker.
2. Integration and production environments swap in Postgres, Redis, NATS/JetStream, Kafka, SQS, Fastify, Express, or Bun solely at module registration (`forRoot()`).

---

## Complete Adapter Matrix

| Adapter Package | Version | Target Contract | Capabilities | Guide |
| --- | --- | --- | --- | --- |
| `latticejs-adapter-bun` | `0.1.0` | `latticejs-http` | Native `Bun.serve()` Web `Request`/`Response` bridge + graceful drain | [HTTP Adapters](./http-adapters.md) |
| `latticejs-adapter-express` | `0.1.0` | `latticejs-http` | Express request/response mount & middleware interop | [HTTP Adapters](./http-adapters.md) |
| `latticejs-adapter-fastify` | `0.1.0` | `latticejs-http` | Fastify v5 high-speed server + WebSocket `onUpgrade` hook | [HTTP Adapters](./http-adapters.md) |
| `latticejs-adapter-postgres` | `0.1.0` | `latticejs-data` | `pg` pool, nested `SAVEPOINT` transactions, `statement_timeout`, `PostgresRepository` | [Data Adapters](./data-adapters.md) |
| `latticejs-adapter-redis` | `0.1.0` | `latticejs-data`, `events` | Zero-dep RESP client, cache backend, Lua rate limit store, pub/sub bridge | [Data Adapters](./data-adapters.md) |
| `latticejs-adapter-nats` | `0.1.0` | `latticejs-events` | Zero-dep NATS text protocol client + JetStream persistent streams | [Messaging Adapters](./messaging-adapters.md) |
| `latticejs-adapter-kafka` | `0.1.0` | `latticejs-events` | Topic event bridge + outbox relay + KafkaJS transport wrapper | [Messaging Adapters](./messaging-adapters.md) |
| `latticejs-adapter-sqs` | `0.1.0` | `latticejs-events` | AWS SQS & LocalStack HTTP transport, visibility backoff, FIFO queues | [Messaging Adapters](./messaging-adapters.md) |

---

## Umbrella Package (`latticejs`)

If you prefer a single convenience install bundling `latticejs-core`, `latticejs-http`, and `latticejs-data`:

```bash
pnpm add latticejs latticejs-adapter-postgres latticejs-adapter-redis
```

```ts
import { Application, Module, data, http } from "latticejs"
import { PostgresDatabase } from "latticejs-adapter-postgres"
import { RedisCacheAdapter } from "latticejs-adapter-redis"
```
