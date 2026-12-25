# Official Adapters

LatticeJS keeps `core`, `http`, `data`, and `events` completely free of infrastructure drivers. Swap servers, databases, caches, or brokers at bootstrap via `latticejs-adapter-*` packages without altering domain services.

---

## Architecture rule

Every official adapter depends **downward** on the canonical package contracts (`latticejs-http`, `latticejs-data`, `latticejs-events`) — canonical packages never import an adapter (`biome.json` enforces this DAG in CI).

## Adapter catalog

| Category | Packages | Doc Guide |
| --- | --- | --- |
| **HTTP Servers** | `latticejs-adapter-bun`, `latticejs-adapter-express`, `latticejs-adapter-fastify` | [HTTP Adapters](./http-adapters.md) |
| **Databases & Cache** | `latticejs-adapter-postgres`, `latticejs-adapter-redis` | [Data & Cache Adapters](./data-adapters.md) |
| **Messaging & Brokers** | `latticejs-adapter-nats` (+ JetStream), `latticejs-adapter-kafka`, `latticejs-adapter-sqs` | [Messaging Adapters](./messaging-adapters.md) |

## Meta-package

If you want `latticejs-core`, `latticejs-http`, and `latticejs-data` locked together in one import:

```ts
import { Application, Module, http, data } from "latticejs"
```
