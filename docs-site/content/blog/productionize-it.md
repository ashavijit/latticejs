---
title: Productionizing it — the ninety percent nobody writes about
description: Databases, transactions, auth, rate limiting, caching, observability, migrations, deploys and shutdown — plus the failure mode each one introduces.
date: 2026-08-26
series: From zero to production
part: 2
tags: production, postgres, observability, operations
---

# Productionizing it — the ninety percent nobody writes about

Part one ended with a service that works on your laptop. This one takes it to something you
would put in front of customers. Every section here adds capability *and* a new way to
fail; the failure modes are the parts worth reading.

## 1. What "production" actually means

Not "it is deployed". A production service is one where you can answer, at 3am, with
evidence:

- Is it up, and for whom?
- What changed most recently?
- Which request failed, and what was the input?
- Is this a code problem, a data problem, or a dependency problem?
- Can I roll back without losing writes?

Every section below exists to make one of those answerable.

## 2. A real database

The in-memory `Map` goes away:

```bash
npm install @latticejs/adapter-postgres
```

```ts
import { PostgresDatabase } from "@latticejs/adapter-postgres"

const db = new PostgresDatabase({
  url: config.databaseUrl,
  poolSize: 10,
  connectTimeoutMs: 5_000,
  statementTimeoutMs: 30_000,
})
```

Note that this adapter depends on `pg` rather than hand-rolling the wire protocol. The
Redis and NATS adapters *do* hand-roll theirs. The difference is not principle, it is
protocol size: RESP2 is five type markers, the PostgreSQL protocol is SCRAM, the extended
query protocol, an OID type system and a decade of edge cases around PgBouncer and RDS.

## 3. Connection pools are a capacity decision

`poolSize: 10` is not a formality. It is the maximum number of queries your process can
have in flight, and it interacts with everything:

- Too small, and requests queue behind each other under load while the database idles.
- Too large, and a hundred pods times fifty connections exhausts `max_connections` and the
  database refuses everyone, including your migrations.

The arithmetic that matters is `pods × poolSize < max_connections − reserved`. Write it
down somewhere, because the person who scales the deployment to 200 pods will not derive
it independently.

### Failure mode

Pool exhaustion looks like latency, not errors. Every request suddenly takes 400ms because
it spends 380ms waiting for a connection. Set `connectTimeoutMs` so it eventually becomes a
visible error instead of an invisible slowdown.

## 4. The repository seam

```ts
const bookmarks = db.repository<BookmarkRow>("bookmarks")

await bookmarks.create({ id, url, title, createdAt })
await bookmarks.findMany({ ownerId })
```

The repository generates parameterized SQL with quoted identifiers. No value is ever
interpolated into a statement, and no identifier reaches the database unquoted — which
closes the injection surface structurally rather than by review.

## 5. Transactions that mean something

```ts
await db.transaction(async (tx) => {
  const bookmark = await bookmarks.create(input, tx)
  await audit.record({ action: "bookmark.created", subject: bookmark.id }, tx)
})
```

Both writes commit or neither does. The `tx` handle must be threaded explicitly — a
transaction that is ambient and invisible is a transaction someone will forget they are
inside.

## 6. Nested transactions and savepoints

```ts
await db.transaction(async (tx) => {
  await bookmarks.create(input, tx)

  await tx.nested(async (inner) => {
    await enrichment.attach(input.url, inner)   // best-effort
  }).catch(() => undefined)                      // failure here must not lose the bookmark
})
```

`nested()` maps to a savepoint. The inner block can fail and roll back to the savepoint
while the outer transaction continues — which is exactly what you want for optional work.

## 7. Commit hooks, and why they exist

```ts
await db.transaction(async (tx) => {
  const bookmark = await bookmarks.create(input, tx)
  tx.onCommit(() => metrics.increment("bookmark.created"))
})
```

Side effects registered with `onCommit` run only if the transaction actually committed.
The alternative — firing the metric inside the transaction — over-counts every rollback,
and you will not notice for months.

## 8. Migrations are code, not a manual step

Schema changes belong in version control, run automatically on deploy, and are strictly
forward-only in production. The rule that saves you: **every migration must be safe to run
while the previous version of the application is still serving traffic**, because during a
rolling deploy it will be.

That means: add columns nullable first, backfill separately, make them required in a later
release. Never rename in one step; add, dual-write, migrate, drop.

## 9. Authentication as a stage

```ts
const authenticate: NamedStage = {
  name: "authenticate",
  handle: async (ctx, next) => {
    const token = ctx.request.header("authorization")?.replace(/^Bearer /, "")
    if (token === undefined) throw new Unauthorized("Missing bearer token.")

    ctx.user = await tokens.verify(token)   // throws Unauthorized on failure
    return next()
  },
}
```

Authentication is a pipeline stage because it must run before every handler, and a stage
is the only thing that structurally cannot be forgotten on a new route.

## 10. Authorization is not authentication

Authentication answers "who is this". Authorization answers "may they do this". Conflating
them produces the classic bug: a valid token for user A fetching user B's data.

```ts
const bookmark = await bookmarks.findById(id)
if (bookmark === undefined) throw new NotFound()
if (bookmark.ownerId !== ctx.user.id) throw new NotFound()   // not Forbidden — see below
```

Returning `NotFound` rather than `Forbidden` for another user's resource avoids leaking
existence. Whether that matters depends on your threat model; decide deliberately rather
than by accident.

## 11. Rate limiting, and the fail-open decision

```ts
HttpModule.forRoot({
  rateLimit: {
    store: new RedisRateLimitStore(redis, { onUnavailable: "allow" }),
    limit: 100,
    windowMs: 60_000,
  },
})
```

The limiter is backed by Redis so limits are shared across pods rather than per-process
(a per-process limit with ten pods is a limit ten times higher than you think).

`onUnavailable: "allow"` means a Redis outage does not take your API down with it. That is
the right default: a rate limiter that fails closed converts a cache outage into a total
outage. If you would rather shed load, set it to deny — but choose.

## 12. Why the limiter is a Lua script

Check-then-increment from the client is a race: two pods read `99/100`, both increment,
both allow. Redis runs the script atomically, so the check and the increment cannot
interleave.

The client also uses `EVALSHA` with a `NOSCRIPT` fallback, because a Redis restart flushes
the script cache and a limiter that breaks permanently after the first restart is worse
than no limiter.

## 13. Caching, and the stampede

```ts
const popular = await cache.get("bookmarks:popular", {
  ttlMs: 60_000,
  staleWhileRevalidateMs: 300_000,
  load: () => bookmarks.popular(),
})
```

Two behaviours matter here. First, **coalescing**: if fifty requests miss the same key at
once, one loader runs and fifty callers await it. Without that, a cold cache produces a
thundering herd against the database at exactly the moment it can least afford one.

Second, **stale-while-revalidate**: between the freshness deadline and hard expiry, the
cached value is served immediately and refreshed in the background. Latency stays flat
across the refresh.

## 14. Cache invalidation by tag

```ts
await cache.set(key, value, { tags: [`owner:${ownerId}`] })
await cache.invalidateTag(`owner:${ownerId}`)
```

In the Redis adapter this is a Lua script, not a client-side loop — reading the tag's
member set and deleting those keys must not interleave with a concurrent write, or an entry
written in between survives an invalidation that should have killed it.

## 15. The two hard problems, honestly

Cache invalidation is hard because it is a distributed consistency problem wearing a
convenience API. The practical stance:

- Cache things that are expensive and tolerate staleness.
- Set a TTL even when you also invalidate explicitly — belt and braces.
- Never cache authorization decisions.

## 16. Structured logs, not strings

```ts
ctx.logger.warn("bookmark rejected", { reason: "duplicate-url", ownerId, url })
```

Fields, not sentences. `grep 'reason=duplicate-url'` works; parsing prose does not. The
logger already carries the request, trace and span ids, so one identifier ties a customer
report to every line the request produced.

## 17. Metrics that answer questions

Four numbers cover most incidents: request rate, error rate, latency distribution (p50,
p95, p99 — never the mean), and saturation (pool usage, queue depth). Everything else is
nice to have.

Latency **percentiles** matter because the mean hides the shape. A service with a 40ms mean
can have a 3s p99, and the p99 is what your customers are complaining about.

## 18. Health probes are two different questions

```text
/health/live    Is the process alive?     Restart me if not.
/health/ready   Should I get traffic?     Route around me if not.
```

Conflating them causes an outage: if liveness depends on the database, a brief database
blip restarts every pod simultaneously, and now you have a cold cache and a stampede on top
of the original problem.

Liveness should check almost nothing. Readiness checks dependencies.

## 19. Shutdown, in the correct order

1. Readiness flips false — the load balancer stops sending new requests.
2. The server stops accepting connections.
3. In-flight requests finish, up to a bounded grace period.
4. `onApplicationShutdown` hooks run in reverse dependency order.
5. The process exits.

Skip step one and every deploy drops the requests already in flight when the pod is
removed from rotation.

## 20. Timeouts everywhere

Every outbound call needs a timeout: database statements, HTTP calls, cache reads. Without
one, a slow dependency does not fail — it consumes your entire connection pool while
appearing healthy, and the outage looks like it started in your service.

```ts
new PostgresDatabase({ statementTimeoutMs: 30_000 })
HttpModule.forRoot({ timeout: { ms: 10_000 } })
```

The request timeout should be shorter than the load balancer's, which should be shorter
than the client's. Mismatched timeouts produce work that nobody is waiting for any more.

## 21. Retries, and the amplification trap

Retries turn a transient blip into success — or a struggling dependency into a dead one. A
service that retries three times turns a 10% failure rate into 30% extra load precisely
when the dependency is already failing.

Rules that hold up: retry only idempotent operations, cap attempts low, use exponential
backoff **with jitter**, and never retry a 4xx.

The framework's default backoff is deliberately jitter-free so tests are deterministic —
which is exactly why you should supply your own with jitter in production.

## 22. Idempotency for writes

```ts
@Post("/")
@Contract({ body: CreateBookmark, response: Bookmark })
async create(ctx: ContractContext<{ body: typeof CreateBookmark }>) {
  const key = ctx.request.header("idempotency-key")
  if (key !== undefined) {
    const existing = await idempotency.find(key)
    if (existing !== undefined) return existing
  }
  // …
}
```

Any client that retries — and every mobile client retries — needs this, or a flaky network
produces duplicate records that look like user error.

## 23. Pagination that survives inserts

Offset pagination (`LIMIT 20 OFFSET 40`) breaks when rows are inserted between requests:
items shift and the reader sees duplicates or misses. Cursor pagination does not:

```ts
@Get("/")
@Contract({ query: ListQuery, response: BookmarkPage })
list(ctx) {
  return this.bookmarks.page({ after: ctx.request.query.cursor, limit: 20 })
}
```

Offsets also get slower as they grow, because the database still walks the skipped rows.

## 24. Multi-tenancy, if you need it

```ts
TenancyModule.forRoot({
  resolver: headerResolver("x-tenant-id"),
  registry: new DatabaseTenantRegistry(db),
  required: true,
})
```

Tenants resolve per request into their own DI scope. Cache keys are namespaced
automatically, because cross-tenant cache bleed is a data breach rather than a bug.

Per-customer behaviour becomes a declared variant rather than an `if (tenant === "acme")`
buried in a service — and the variant shows up in the graph, where you can audit it.

## 25. Secrets are not configuration

Configuration can sit in a file. Secrets cannot. Load them from the environment or a secret
manager, never from the repository, and make sure they never reach a log:

```ts
const config = defineConfig({
  databaseUrl: url().secret(),   // redacted in logs and in `lattice config`
})
```

Then verify. The most common leak is not a config file in git — it is a debug log of the
whole config object.

## 26. Containerizing

```dockerfile
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/main.js"]
```

Two stages so build tooling does not ship. `USER node` so the process is not root. No
`npm start` wrapper, so signals reach the process directly — otherwise `SIGTERM` goes to
npm and your graceful shutdown never runs.

## 27. The deploy pipeline

Every push: install, lint, typecheck, test, build. Every merge to main: the same, then
build an image, run migrations, deploy with a rolling update, watch error rate.

The non-negotiable is that **the deploy is the same command every time**. A deploy someone
performs by hand is a deploy that is done differently under pressure.

## 28. Rolling deploys need version tolerance

During a rolling update both versions run at once. That means:

- New code must read old rows; old code must survive new rows.
- Never remove an API field in the same release that stops writing it.
- Migrations must be compatible with the previous version (section 8).

## 29. Observability beyond logs

Correlation ids tie logs together within a service. Across services you need trace
propagation: accept `traceparent`, pass it on, and one identifier spans your whole request
path.

Without it, a distributed system gives you N independent log streams and no way to line
them up.

## 30. Load-shedding beats collapse

When saturated, a service should reject some work quickly rather than accept everything and
serve nothing. Queue depth limits, request timeouts and rate limits are all load-shedding
mechanisms.

The failure to avoid: unbounded queues. They convert an overload into an outage that
persists long after load subsides, because the queue is still draining requests whose
clients gave up minutes ago.

## 31. Backups you have actually restored

An untested backup is a hypothesis. Restore into a scratch environment on a schedule and
measure how long it takes — that number is your real recovery time objective, and it is
usually much larger than anyone assumed.

## 32. What to do first

If this list is overwhelming, the order that buys the most safety per hour:

1. Timeouts on every outbound call.
2. Structured logs with correlation ids.
3. Readiness and liveness split correctly.
4. Graceful shutdown.
5. Error rate and p99 latency alerting.
6. A tested restore.

Everything else can wait for the first incident to prioritize it for you.

## 33. What is still missing

The service is now solid but synchronous: every effect happens inside the request. Sending
an email, updating a search index or charging a card inside the request means a slow
dependency becomes a slow API, and a crash mid-request loses the effect entirely.

Parts three and four take that on directly — first in a streaming product where the work is
genuinely asynchronous, then in a financial one where losing an effect is unacceptable.
