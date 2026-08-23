# @latticejs/adapter-redis

Redis for LatticeJS: cache backend, distributed rate limiting, and cross-instance event
fan-out. **Zero dependencies** — the adapter speaks RESP directly over `node:net`, with
pipelining, pub/sub on a dedicated connection, and reconnection with backoff.

```ts
import { RedisCacheAdapter, RedisRateLimitStore, RedisEventBridge } from "@latticejs/adapter-redis"

// Cache — same contract as the in-memory adapter, nothing else changes:
CacheModule.forRoot({ adapter: new RedisCacheAdapter({ url: process.env.REDIS_URL }) })

// Rate limiting shared across every instance behind the load balancer:
HttpModule.forRoot({ rateLimit: { limit: 300, store: new RedisRateLimitStore({ url }) } })

// Events fanned out across instances (fire-and-forget; put the Outbox in front for durability):
const bridge = new RedisEventBridge(bus, { url })
await bridge.start()
```

Semantics worth knowing:

- **Cache** carries `freshUntil`/`expiresAt` in-band, so stale-while-revalidate behaves
  identically to the memory adapter; Redis `PX` is the hard eviction. Tags are sets,
  invalidated in one pipelined pass. Implements `onHealthCheck`, so `/health` reports it.
- **Rate limiting** is atomic via Lua (`EVAL`) — fixed window and token bucket both — and
  **fails open** by default when Redis is unreachable (`onUnavailable: "deny"` to flip):
  brief over-admission beats turning a Redis blip into a full outage.
- **The event bridge** stamps every envelope with an origin id so an instance never
  re-processes its own publications. Pub/sub is fire-and-forget: an instance that is down
  misses messages — that is Redis, not the adapter; relay from the Outbox when delivery
  must survive restarts.

## Production posture

Supported: TLS (`rediss://` or `tls: true | ConnectionOptions` — required by ElastiCache
in-transit encryption, Upstash, Azure), ACL usernames (Redis ≥ 6), `EVALSHA` script caching
with `NOSCRIPT` fallback, TCP keepalive, bounded pending queue (`maxPending`, default
10 000), and hung-server teardown: a command that exceeds its deadline destroys the
connection so every in-flight caller fails fast and recovery goes through reconnect —
instead of each caller serving its own full timeout against a dead peer. Tag invalidation
is a single atomic Lua pass.

**Explicit non-goals (for now): Redis Cluster and Sentinel.** This client targets a single
endpoint — which covers self-hosted primaries and every managed offering that fronts the
cluster with one address. If your deployment hands out `MOVED` redirects, use a proxying
endpoint or wait for the cluster-aware client.

Tests run against real Redis when `REDIS_URL` is set (CI does) and an in-process RESP
server otherwise — same suite, same client, same wire protocol.
