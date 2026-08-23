# 0007. Own Router, Abstracted HTTP Server

Own the radix-tree router and the request pipeline, abstract the server behind a narrow adapter interface, default to Node's built-in `http`, and ship Fastify as the first-party adapter.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §7](../CANON.md), [CANON §2](../CANON.md), [CANON §16](../CANON.md), `@latticejs/http`, `adapters/fastify`, `adapters/express`

## Context

Two separable questions get conflated in this area, and the answers differ:

1. **Who owns routing?** (path matching, params, route metadata)
2. **Who owns the server?** (socket, HTTP parsing, request/response objects)

NestJS answers "the underlying framework" to both. `@nestjs/platform-express` delegates routing to
Express' router; `@nestjs/platform-fastify` delegates to Fastify's `find-my-way`. That produces
observable inconsistencies between platforms — route matching precedence differs, wildcard syntax
differs, and the well-known Express 4 → 5 `path-to-regexp` change broke Nest route patterns that
worked fine on Fastify. It also means route information does not exist as data until the underlying
router has been configured, which is too late for us.

Our constraints make question 1 easy and question 2 interesting:

- **`RouteNode`s must exist in the graph before any adapter is bound**
  ([ADR 0003](0003-application-graph-as-ir.md)). `lattice routes` and OpenAPI generation run against
  `dist/graph.json` with no server started at all. A delegated router cannot provide that.
- **Both authoring forms must produce identical `RouteNode`s**
  ([ADR 0004](0004-dual-authoring-api.md)). Route semantics must be ours, not inherited from
  whichever server is installed.
- **The pipeline is ordered and fixed** (CANON §7):
  `context → auth → authz → validation → rate limit → transaction → handler → serialization → response`,
  with `onError` at every stage. That is not a middleware pile, and it does not map onto Express'
  `next()` chain or Fastify's hook lifecycle without loss.
- **`@latticejs/http` may depend only on `core` and `data`** ([ADR 0001](0001-six-package-boundary.md)),
  so the default server cannot be a third-party package.
- **Cold start < 100 ms and HTTP overhead < 15% over the raw adapter** (CANON §16).

## Decision

### 1. We own the router

A radix tree in `packages/http/src/router/`, built from `graph.routes` at bootstrap. It is not
pluggable, and no adapter's router is ever used.

Route syntax is ours and identical on every adapter:

```text
/users                  static
/users/:id              named parameter
/files/*path            wildcard (captures the remainder)
/orders/:id/items/:sku  multiple parameters
```

Matching precedence is **static > parameter > wildcard**, resolved at tree-build time, and asserted
in `packages/http/test/router/precedence.test.ts`. The tree is frozen after bootstrap; there is no
`addRoute()` at runtime, consistent with the frozen-graph invariant.

Lookup is `O(k)` in the path length with no backtracking and no regular expressions on the hot path.
Params are captured into a pre-sized array, not an object literal, and materialised lazily.

### 2. We own the pipeline

The nine stages above are compiled per route into a single closure at bootstrap. Stages that a route
does not use are **not present in the closure** — a route with no guards has no authz stage, not an
empty one. The `onError` handler is attached per stage so an error reports which stage produced it:

```text
❌ LATTICE_PIPELINE_ERROR  stage=validation  route:POST /users
```

### 3. We abstract the server behind a narrow interface

The adapter's entire job is: bind a socket, hand us a request, take a response back. It does not
route, it does not validate, it does not know about DI.

```ts
// packages/http/src/adapter/http-adapter.ts
export interface HttpAdapter {
  readonly name: string

  listen(options: ListenOptions, handler: AdapterHandler): Promise<ListeningServer>
  close(): Promise<void>
}

export type AdapterHandler = (req: LatticeRequest, res: LatticeResponse) => Promise<void>

export interface LatticeRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly raw: unknown                   // adapter-specific; `unknown`, per CANON §16
  body(): Promise<Uint8Array>
  stream(): AsyncIterable<Uint8Array>
}

export interface LatticeResponse {
  status(code: number): this
  header(name: string, value: string): this
  send(body: Uint8Array | string): Promise<void>
  sendStream(body: AsyncIterable<Uint8Array>): Promise<void>
}
```

Four methods on the adapter, six on the request, four on the response. That is the whole surface.
**Users never import adapter types** (CANON §7) — `ctx.request` is a `LatticeRequest`, never a
`FastifyRequest`. `raw` is typed `unknown` and requires an explicit narrow, so reaching for it is
visible in review.

### 4. Node `http` is the default; Fastify is the first-party adapter

```ts
import { Application } from "@latticejs/core"
import { AppModule } from "./app-module.js"

const app = await Application.create(AppModule)
await app.listen(3000)                                  // node:http, zero dependencies
```

```ts
import { fastifyAdapter } from "@latticejs/adapter-fastify"

const app = await Application.create(AppModule, { adapter: fastifyAdapter() })
await app.listen(3000)
```

| Adapter | Package | Status | Why |
| --- | --- | --- | --- |
| `node:http` | `@latticejs/http` (built in) | Default | Zero dependencies; keeps the minimum install at two packages |
| Fastify | `@latticejs/adapter-fastify` | First-party, tier 1 | Fastest mature Node server; ecosystem of plugins users already run |
| Express | `@latticejs/adapter-express` | First-party, tier 2 | Migration path for teams with Express middleware they cannot drop |
| Bun | `@latticejs/adapter-bun` | First-party, tier 2 (phase 3) | `Bun.serve()` |
| Deno / uWS / others | community | — | The interface is public and stable |

Tier 1 means the full conformance suite runs in CI on every commit. Tier 2 means it runs nightly and
on release.

**Every adapter passes the same conformance suite.** `packages/http/test/conformance/` exports ~120
cases — routing precedence, param decoding, 404/405 behaviour, header casing, streaming bodies,
early client disconnect, `HEAD` handling, 100-continue, malformed request lines, large bodies, and
backpressure. An adapter that does not pass is not published. This is what makes "swap the adapter,
behaviour is identical" a checkable claim rather than a hope.

### 5. What adapters are *not* allowed to do

- Register routes with their own router.
- Observe or alter the pipeline.
- Expose their types through any public `@latticejs/http` signature.
- Depend on anything but `@latticejs/http` and their own server package
  ([ADR 0001](0001-six-package-boundary.md)).

## Performance budget

CANON §16 fixes two numbers. This decision is what they mean concretely.

**Budget: LatticeJS overhead ≤ 15% of the raw adapter's throughput**, measured with autocannon
(`benchmarks/http/`) on the same machine, same Node version, same handler body, warm.

```text
Reference targets (Node 24, 4-core CI runner, 100 connections, 10 s, JSON echo)
─────────────────────────────────────────────────────────────────────────────
  raw node:http                     ~62,000 req/s      baseline
  LatticeJS on node:http            ≥ 52,700 req/s     ≤ 15% overhead   ← CI gate
  raw fastify                       ~78,000 req/s      baseline
  LatticeJS on adapter-fastify      ≥ 66,300 req/s     ≤ 15% overhead   ← CI gate
```

The 15% has to be spent deliberately. The per-request budget, measured with mitata in
`benchmarks/micro/`:

| Cost | Budget | Note |
| --- | --- | --- |
| Radix lookup + param capture | ≤ 1.5 µs | No regex, no backtracking, pre-sized param array |
| Request-scope child container | ≤ 2.0 µs | Only created if the route has request-scoped deps |
| `AsyncLocalStorage` context | ≤ 1.0 µs | One `run()` per request, not per stage |
| Body parse + DTO validation | ≤ 4.0 µs | Compiled validator ([ADR 0006](0006-own-schema-core-with-standard-schema-bridge.md)), 5-field object |
| Serialization | ≤ 2.5 µs | Compiled serializer from the DTO AST |
| Pipeline dispatch | ≤ 1.0 µs | Pre-compiled closure; unused stages absent |
| **Total** | **≤ 12 µs** | ~13% of a 62k req/s baseline's ~16 µs/req budget |

Three consequences of the budget on design, all binding:

1. **Nothing is allocated per request that can be allocated per route.** Validators, serializers,
   the pipeline closure and the route's guard list are built once at bootstrap.
2. **The request-scoped container is created lazily.** A route whose entire dependency closure is
   Singleton-scoped never constructs a child container — determined statically from the graph
   ([ADR 0005](0005-di-scopes-and-resolution.md)), not checked at runtime.
3. **`AsyncLocalStorage` is entered once**, at the context stage, not per pipeline stage. ALS
   `run()` is the single largest fixed cost in the list and it is not re-entered.

CI asserts both gates on every PR against `benchmarks/http/`, with a 3-run median and a 5% tolerance
band to absorb runner noise. A regression fails the build; a regression that is intentional needs a
budget change in this ADR's successor.

## Consequences

### Positive

- **Route behaviour is identical on every adapter**, because there is only one router. The Express 4
  → 5 `path-to-regexp` class of breakage cannot reach our users.
- **`RouteNode`s exist before any server is bound**, so `lattice routes`, OpenAPI generation and
  doctor rules run against `dist/graph.json` in CI with no port, no adapter and no
  `@latticejs/adapter-*` installed. This is the property that makes
  [ADR 0003](0003-application-graph-as-ir.md) pay off in HTTP.
- **The minimum install is two packages** with zero third-party runtime dependencies, because the
  default adapter is `node:http`. Directly serves the < 100 ms cold-start budget — there is no
  Fastify plugin graph to construct at startup.
- **Adapters are ~200 lines and independently versioned.** A Fastify 6 major is a patch to
  `@latticejs/adapter-fastify`, not a framework release ([ADR 0001](0001-six-package-boundary.md)).
- **The pipeline is ours**, so `onError` per stage, per-stage tracing spans, and transaction
  wrapping are first-class rather than assembled from middleware ordering conventions.
- **The conformance suite makes "swap the adapter" verifiable**, including for community adapters.
- **Fastify users keep their ecosystem** — `@fastify/*` plugins still work, registered on the raw
  server through the adapter's `configure` hook, for things genuinely below our layer (HTTP/2, TLS
  session handling, `@fastify/multipart` at the socket level).

### Negative

- **We own a router, forever.** Path matching, percent-decoding, trailing-slash policy, case
  sensitivity, `HEAD`-implies-`GET`, `OPTIONS` and 405 `Allow` headers, and unicode in paths are all
  our bugs now. `find-my-way` has absorbed a decade of these.
- **We own an HTTP correctness surface**, which is a security surface: request smuggling
  interactions, header injection through response headers, path traversal via encoded separators,
  and body-size limits. The `node:http` default means Node handles parsing, which shrinks but does
  not eliminate this.
- **The abstraction costs some ceiling.** We cannot use Fastify's schema-compiled fast JSON
  serializer or its router, so `LatticeJS on Fastify` will never match raw Fastify. The 15% budget
  is the explicit price, and someone will benchmark it and post the number.
- **Fastify plugins that assume they own routing do not work.** `@fastify/rate-limit` scoped per
  route, `@fastify/swagger`, and anything hooking `onRoute` see an application with one catch-all
  route. We provide first-party equivalents (rate limiting is a pipeline stage, OpenAPI comes from
  the graph), but the incompatibility is real and will surprise people.
- **`ctx.request.raw` is an escape hatch that will be used**, and code that narrows it to
  `FastifyRequest` is code that cannot change adapters. Typing it `unknown` makes that visible; it
  does not prevent it.
- **Four tiers of adapter is a support matrix.** Tier 2 adapters will lag on new pipeline features,
  and users will find the gap.
- **Benchmarks in CI are noisy.** A 5% tolerance band on a shared runner will produce occasional
  false failures and occasional missed 6% regressions.

### Neutral

- Streaming, WebSockets and HTTP/2 push are adapter-capability-gated: the adapter declares
  `capabilities: { stream: true, websocket: false }` and the graph records which routes need what,
  so binding a route that needs an unsupported capability is a bootstrap error rather than a runtime
  one.
- `node:http` being the default is a deliberate performance *floor*, not a recommendation. Production
  guidance is Fastify; the default exists so that `lattice new` works with two packages installed.
- Express support is a migration affordance. It is tier 2 and will stay tier 2.
- The `HttpAdapter` interface is public API and versioned with the six packages, so a change to it
  requires a changeset and, if it is a shape change, its own ADR.

## Alternatives considered

### A. Build directly on Fastify — no abstraction

Make Fastify a dependency of `@latticejs/http`, use its router and its lifecycle hooks, and ship one
supported server.

**Why rejected:** it breaks three canonical rules at once. (1) `@latticejs/http` may depend only on
`core` and `data`; Fastify would be the first third-party runtime dependency in the minimum install,
against the cold-start budget. (2) Route metadata would not exist until Fastify's router is
configured, so `lattice routes` and OpenAPI generation could no longer run against `dist/graph.json`
without booting a server — the property [ADR 0003](0003-application-graph-as-ir.md) exists to
provide. (3) It hands our release cadence to Fastify's majors. The performance gain is also smaller
than it looks: most of the win from `find-my-way` and `fast-json-stringify` is available to us,
because we compile validators and serializers from the DTO AST anyway
([ADR 0006](0006-own-schema-core-with-standard-schema-bridge.md)).

### B. Express only

Support one server, the most widely known one, and accept the performance ceiling.

**Why rejected:** Express is roughly 3× slower than Fastify on the same handler, which makes the
< 15% overhead budget meaningless — we would be shipping a framework whose default configuration is
uncompetitive on every published benchmark. Express 5's `path-to-regexp` change also demonstrated
exactly the coupling risk we are avoiding. Express remains valuable as a tier-2 adapter for teams
with existing middleware, and that is where it belongs.

### C. Raw uWebSockets.js binding

Skip Node's HTTP stack and bind `uWebSockets.js` directly for maximum throughput.

**Why rejected:** it is a native addon, which means prebuilt binaries per platform and Node ABI
version, a hard failure on any platform without one, and no support in environments that forbid
native modules (many serverless runtimes, some enterprise base images). Its request/response objects
are also invalidated after the handler returns, which is incompatible with our async pipeline and
with `AsyncLocalStorage`-propagated context — every buffer would need copying, eroding the advantage.
And a native dependency in the default path contradicts the zero-dependency posture. It is a
perfectly good **community adapter** and the interface admits one.

### D. Abstract the server *and* delegate routing to the adapter (the NestJS model)

Keep the adapter abstraction but let each adapter use its own router, translating our route
definitions into theirs.

**Why rejected:** it is the worst of both — we still write and maintain the abstraction, but we get
inconsistent behaviour across adapters as the reward. Wildcard syntax, precedence and param decoding
differ between Express and `find-my-way`, so the conformance suite could not pass on both without
translating semantics we do not control. It also leaves route metadata unavailable until adapter
bind time. Nest lives with this and its issue tracker records the cost.

### E. Web-standard `Request`/`Response` as the adapter interface

Use the Fetch API's `Request`/`Response` objects as the boundary (the Hono/Elysia posture), giving
free portability to Bun, Deno, Cloudflare Workers and anything WinterCG-shaped.

**Why rejected for 1.0, and worth revisiting:** on Node, `Request`/`Response` are meaningfully
slower than the raw `IncomingMessage`/`ServerResponse` path — constructing a `Request` per inbound
call allocates a `Headers` map and a `ReadableStream` whether or not the handler reads the body. On
a 12 µs budget that is a large fraction spent on portability our primary target does not need. Our
`LatticeRequest`/`LatticeResponse` interface is deliberately shaped so a Fetch-based adapter is a
straightforward implementation, and a Workers adapter is on the phase-3 list. If Node's undici-backed
`Request` closes the gap, a successor ADR should reconsider making it the native interface.

## References

- [CANON §7 — HTTP](../CANON.md)
- [CANON §2 — Package boundary](../CANON.md)
- [CANON §16 — Quality bars and performance budgets](../CANON.md)
- [raw.md §10, §11, §12 — controller design, pipelines, interceptors](../../raw.md)
- [HTTP package spec](../packages/http.md)
- [Benchmarks plan](../plan/07-benchmarks.md)
- [ADR 0001 — Six package boundary](0001-six-package-boundary.md)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [ADR 0005 — DI scopes and resolution](0005-di-scopes-and-resolution.md)
- [ADR 0006 — Own schema core with a Standard Schema bridge](0006-own-schema-core-with-standard-schema-bridge.md)
