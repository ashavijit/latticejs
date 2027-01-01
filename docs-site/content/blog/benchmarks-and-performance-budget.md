---
title: "Inside the Benchmarks: 27.6ms Cold Start & 14% HTTP Overhead Over node:http"
description: "How LatticeJS measures cold start and HTTP overhead against bare node:http and Fastify in CI, and the exact hot-path optimizations keeping overhead within budget."
date: "2026-12-26"
tags: "benchmarks, performance, radix-router, cold-start, node-http"
series: "Engineering"
part: 3
---

# Inside the Benchmarks: 27.6ms Cold Start & 14% HTTP Overhead Over node:http

Raw requests-per-second claims in framework marketing pages are notoriously unreliable. Depending on which M4 Max laptop ran `wrk` or whether `JSON.stringify()` was bypassed by pre-serializing a static `"hello"` buffer, you can make almost any library look fast while hiding slow cold starts and per-request allocation bottlenecks.

LatticeJS takes a different approach in [`benchmarks/`](https://github.com/ashavijit/latticejs/tree/main/benchmarks): **measure every metric relative to bare `node:http` on the same machine in the same CI job**, and fail the pull request if overhead crosses a hard budget.

## Benchmark 1: Cold Start (`benchmarks/cold-start.mjs`)

Serverless containers, worker autoscalers, integration test suites (`createTestServer`), and CLI commands all pay cold-start latency repeatedly. `cold-start.mjs` spawns `benchmarks/servers/lattice-app.mjs` **7 separate times** as fresh OS child processes and takes the **median**:

```js
// Excerpt from benchmarks/servers/lattice-app.mjs
const frameworkStart = performance.now()
const { Application, defineModule, defineService } = await import("latticejs-core")
const { HttpModule, routes } = await import("latticejs-http")
// Build AppModule, resolve UserService, validate graph, bind listening socket on 127.0.0.1:0
const app = await Application.create(AppModule, { silent: true, shutdownHooks: false })
const [address] = await app.listen(0, "127.0.0.1")
const frameworkMs = performance.now() - frameworkStart
```

- **Measured framework boot (`Application.create + listen`):** **`27.6 ms`** median (CI Budget **B1:** `< 100 ms`).
- **Why it boots under 30ms:** `latticejs-core` has **0 external npm dependencies**, runs no `reflect-metadata` prototype scans, and lowers functional/decorated modules straight into flat Map bindings.

## Benchmark 2: HTTP Overhead vs Bare `node:http` (`benchmarks/http-overhead.mjs`)

`http-overhead.mjs` spawns three identical HTTP servers back-to-back on ephemeral `127.0.0.1:0` sockets and drives load against each using `autocannon` (`50` concurrent connections over `5` seconds, best of two passes to cancel shared-runner jitter):

1. **`raw-node.mjs`:** Pure `node:http.createServer()` executing `JSON.stringify(...)` dynamically on every request (caching a pre-stringified buffer would turn a dynamic JSON API benchmark into a static file server).
2. **`lattice-app.mjs`:** Full `Application` with Graph IR validation, `HttpModule` 11-stage pipeline, compressed `RadixTree` lookup, `LatticeContext`, and response serialization.
3. **`fastify-app.mjs`:** Minimal plain Fastify route handler with logger disabled, serving as industry reference calibration.

Two payload shapes run in sequence:
- **`echo` (`GET /users`):** ~26-byte payload — intentionally hostile so fixed per-request framework costs dominate the ratio. Reported transparently as the fixed-cost floor.
- **`payload` (`GET /users/catalog`):** 24 catalog objects (~2 KB JSON body) representing a realistic microservice read response. **This ratio is asserted in CI (`overhead < 15%`).**

### Observed CI Numbers (`v0.1.0`)

| Metric / Budget | Target Scenario | Measured Baseline | CI Gate |
| --- | --- | --- | --- |
| **B1 Cold start** | `Application.create + listen` (7 runs median) | **`27.6 ms`** | `< 100 ms` local |
| **B2 Reference HTTP overhead** | `2 KB` JSON catalog vs raw `node:http` (`~41.2k req/s`) | **`14.0 %`** overhead | **`<= 15 %` asserted in CI** |
| **B3 Hostile echo floor** | `26 B` minimal JSON vs raw `node:http` | Reported floor | Non-gating diagnostic |

Reproduce locally anytime:

```bash
pnpm build
pnpm bench
# Or gate strictly like CI:
node benchmarks/http-overhead.mjs --assert
```

## Four Hot-Path Engineering Decisions Behind 14% Overhead

Getting a modular DI + validation + pipeline runtime within 14% of raw `node:http` required removing invisible per-request allocations across every hot path:

### 1. Pre-Bound Controller Resolution at Boot

`HttpTransport` resolves `Singleton` controllers once at startup via `container.resolveById(id)` and attaches bound method references directly to each compiled `RadixTree` leaf. Normal singleton HTTP handlers execute **zero** DI lookups per request.

### 2. Lazy V8 Hidden-Class `LatticeContext`

Every request allocates a single fixed-shape `LatticeContext` class instance (keeping V8 monomorphic inline caches intact), but expensive fields live behind lazy getters:
- `ctx.logger` allocates a child logger only if called.
- `ctx.state` allocates a `Map` only if middleware or handlers write keys (`hasState` guards cleanup).
- `ctx.scope` only allocates a `Scope.Request` container map when resolving a request-scoped token.
- `ctx.signal` only constructs an `AbortController` if code reads `ctx.signal`.

### 3. Compressed Radix Path Matching

`RadixTree` merges shared path prefixes (`/users`, `/orders/:id`, `/files/*`) into static edges inspected cleanly via character/segment indices without allocating per-route regular expressions or iterating middleware regex arrays.

### 4. Serialization Without Double-Validation

Inside `Contract`, request inputs (`params`, `query`, `body`) validate in a single combined pass, while outbound responses run `contract.response.serialize()` (stripping extra fields cleanly) without wasting CPU re-validating every outbound object unless `validateResponse: true` is opted into.

## Honest Performance Trade-Offs

- Enable heavy stages (`compression`, large `bodyParser` JSON trees, external Redis `rateLimit` network round-trips) and your endpoint latency becomes I/O-bound, not framework-bound — benchmark your actual payload and database query profile rather than microbenchmarks alone.
- Enabling `Scope.Request` on a controller legitimately trades per-request DI map allocation for strict request isolation. Use `Scope.Singleton` or `Scope.Tenant` for high-throughput read paths.

## Comparing `bodyParser`, `etag`, and `timeout` Cost Profiles

Understanding where overhead lives helps architects tune production deployments intentionally rather than disabling security globally:

| Stage Enabled | Typical Incremental Cost | When It Actually Matters |
| --- | --- | --- |
| `requestId` + `securityHeaders` | Negligible (~1% total throughput) | Header strings & lazy `x-request-id` correlation keep latency sub-microsecond |
| `etag` (`strength: "weak"`) | SHA hash up to `maxBytes` | Essential on read-heavy `GET` endpoints to short-circuit `304 Not Modified` |
| `bodyParser` (`unknown: "raw"`) | Synchronous skip on bodyless GET/HEAD | Streaming byte counter aborts >1MiB floods before `JSON.parse()` runs |
| `timeout({ ms: 10_000 })` | One unref'd timer + `Promise.race` | Cancels downstream Postgres/Redis calls cleanly via `AbortController` on overload |
| `compression({ threshold: 1024 })` | Skips bodies `< 1 KB` completely | Offloads bandwidth on large catalogs while keeping small JSON pings unbuffered |

Look closely at `packages/http/src/middleware/body-parser.ts`: for `GET` and `HEAD` requests (`!BODY_METHODS.has(request.method)`), `bodyParser` executes a **synchronous pass-through return `next()`** without allocating a single promise or microtask. Every stage in the 11-step HTTP pipeline is written around this same principle: zero allocated timers, maps, or streams unless the incoming request shape actually demands them.

## Running Your Own Custom Adapter Benchmark (`BunHttpAdapter` vs `NodeHttpAdapter`)

Because adapters swap cleanly behind `HttpModule.forRoot({ adapter })`, engineering teams can verify HTTP transport performance under identical application routing, `@Contract` DTO parsing, and DI middleware locally:

```bash
# 1. Measure baseline Node transport against bare node:http
node benchmarks/http-overhead.mjs --assert

# 2. Measure 7-spawn median cold start
node benchmarks/cold-start.mjs
```

Whenever CI passes `HTTP overhead <= 15%`, you have executable proof — not stale screenshot charts — that new features introduced zero accidental per-request bottlenecks across `latticejs-core`, `latticejs-data`, or `latticejs-http`.

## Next Steps

- Run the benchmark suite directly or inspect [Performance & Migration Reference](/docs/reference/performance-and-migration).
- See how routing compiles inside [Routing, Pipeline & Middleware](/docs/concepts/routing-and-pipeline).
- Read [Revamping an Example App](/blogs/revamping-event-driven-orders-app) for multi-module real-world patterns.
