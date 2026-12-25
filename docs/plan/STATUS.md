# LatticeJS — Where We Are, What's Next

One page of truth about implementation state, written against the code rather than the plan.

**Status:** Living document · **Last updated:** 2026-12-26 (`v0.1.0` unscoped release prep; Cloudflare docs deployment; manual CI triggers)

> The numbered plan files (`03-phase-1-mvp.md` and siblings) were generated before
> implementation and describe an API that changed while being built (see `CLAUDE.md`).
> This file supersedes their status claims. CANON still rules on decisions.

---

## 1. Done and verified

| Package | State |
| --- | --- |
| `latticejs-core` | Application, five-scope DI, modules + visibility, graph IR + validator, 13 lifecycle hooks, config, errors, structured logger, tenancy (registry, 8 resolvers, scope manager, per-tenant providers), plugins, `Application.inspect()`, AOT manifest verification & `bootAot` |
| `latticejs-http` | Radix router (compressed, backtracking), request pipeline, 11 built-in middleware, Node adapter (abort signal, drain-safe streaming, keep-alive draining), contracts on routes, dual authoring APIs, graceful shutdown, WebSockets (zero-dep RFC 6455: `defineSocket`, rooms, hub pushes via `SOCKETS`, authorize-before-handshake, protocol-correct closes) |
| `latticejs-data` | Schema core + `dto()` + `Infer<>` + JSON Schema 2020-12 / OpenAPI fragments + Standard Schema bridge; cache (stampede-safe, tags, SWR, tenant namespacing); database (transaction engine, savepoints, commit/rollback hooks, serialized memory driver); config layering + secrets |
| `latticejs-cli` | 15 commands (incl. `openapi`, `asyncapi`, `ui`, `diff`, `impact`), `lattice.config.ts`, `app.config.metadata.json` (JSONC, auto-generated banner), `lattice build --static` & `aot.manifest.json`, `lattice graph --format=html\|mermaid\|dot`, `lattice dev --ui`, schematics, zero dependencies |
| `latticejs-events` | `event()` with validated payloads + correlation capture, `EventBus` (at-least-once, retry, DLQ, replay, pre-start buffering), `@OnEvent` + `defineHandler` (graph-discovered, `consumes` edges), transactional `Outbox` + `publishAfterCommit`, workflows (`defineWorkflow`, durable saga engine with crash resume, event triggers, graph `WorkflowNode`s), queues (`defineQueue`/`JobQueue`: delays, retries, dead-letter, idempotency keys, crash recovery, graph `QueueNode`s), AsyncAPI 3.0 (`buildAsyncApiDocument`, `asyncApiDocument`) |
| `latticejs-devtools` | `runDoctor` advisory rules (god-module, orphan-event, workerless-queue, uncontracted-route, variant-without-fallback, unused-export, deep-import-chain), `diffGraphs`, blast-radius queries, full Mermaid/DOT graph rendering, self-contained HTML/live Devtools UI (`renderDevtoolsHtml`, `createDevtoolsHandler`), static TypeScript AST analyzer (`analyzeProject`, `reconcileGraphs`, `buildArtifacts`) — core-only dependency |
| `latticejs` | Meta-package (core+http+data) with a CI-enforced no-collision barrel |

Quality floor: **427 passing tests (433 total), coverage above the CANON bars, Biome clean, strict TS, dual
ESM+CJS builds, live-server smoke-tested, CI + changesets + tag publishing + benchmarks in place.**

Also landed: health probes on by default (`/health`, `/live`, `/ready` off `onHealthCheck`,
per-check timeouts, 503-on-drain), OpenAPI 3.1 assembled from live contracts (served opt-in,
`lattice openapi`, `openApiDocument(graph)`), testing kit (`createTestApp` overrides +
`createTestServer`), `Plugin.finalize(graph)` for graph-keyed artifacts, and provider
overrides that replace every module's binding of a token.

Pulled forward from later phases: tenant DI + per-tenant business logic (phase 3),
cache/database (phase 2), graph tooling (phase 4's first slice).

## 2. Not done

| Gap | Detail |
| --- | --- |
| **A5 perf** | Round two (2026-08-24, profiler-led) cut payload overhead to ~**14%** on the multi-core reference rig — the budget is met there — and lifted absolute throughput +18% (34.8k → 41.2k req/s). What landed: string bodies ride `end(string)` to a merged header+body write (no Buffer copy), headers batch into one `writeHead`, the per-request AbortController + client-disconnect link and trace/span id generation and query/ip/protocol parsing are all lazy, ETag/compression consult `ctx.state` only if a stage touched it (`Context.hasState`), and the dispatch chain dropped its extra async frames + flush wait. **Still open:** on CI's 2-vCPU runner the same code measures ~27% — per-request CPU converts 1:1 into throughput there, and the remaining CPU gap is the ALS frame, the promise chain, and per-request wrapper allocations. Bench job stays `continue-on-error` until that closes. |
| ~~`latticejs-devtools`~~ | **Shipped 2026-08-24**: `runDoctor` (7 advisory architecture rules with thresholds), `diffGraphs` (structural PR-shape review by stable node id), `dependentsOf`/`dependenciesOf`/`moduleSurface`. Core-only dependency, pure graph JSON in/out. |
| **Adapters** | Eight shipped: `adapter-redis` (cache, distributed rate-limit, event fan-out; zero-dep RESP client), `adapter-postgres` (`pg` pooling, savepoint transactions, repository, outbox), `adapter-fastify`, `adapter-express`, `adapter-bun`, `adapter-nats` (core NATS + JetStream streams/durable pull consumers), `adapter-kafka` (topic event bridge + KafkaJS transport), `adapter-sqs` (HTTP JSON SQS client + event bridge with FIFO & visibility backoff). |
| **Examples** | Four shipped under `examples/`: `rest-api` (CRUD + contracts + OpenAPI), `saas` (multi-tenancy + per-tenant providers + tenant-namespaced cache + Postgres/Redis hooks), `event-driven` (transactional outbox + compensating saga workflow + background job queue + WebSocket notifications + AsyncAPI 3.0), and `orm-integrations` (Drizzle, Kysely, and Prisma transaction + outbox recipes). |
| **Phase 3 remainder** | **Complete 2026-08-24.** Workflows (`defineWorkflow` + saga compensation + durable resume + event triggers), queues (`defineQueue`/`JobQueue` with delays, retries, dead-letter, crash recovery), and WebSockets (zero-dep RFC 6455 `defineSocket` with rooms/hubs/authorize) all landed with graph nodes. Outbox and tenant DI landed earlier. |
| **Docs site** | Built under `docs-site/` — Next.js App Router + MDX with static export (`output: "export"`), standalone npm project so the toolchain never weighs down the framework install. Renders `docs/` directly as the single source of truth (no copying), covering reference canon, all core packages & adapters, guides, ADRs, roadmap/status, and blog writing. Deployed via `.github/workflows/deploy-docs.yml` to Cloudflare Workers (`docs-site/wrangler.jsonc`) at [`https://latticejs.avijits.in`](https://latticejs.avijits.in). |

## 3. The plan

Three tracks, in recommended order. Work packages are sized S/M/L.

### Track A — Protect what exists (do first)

| Id | Work | Size |
| --- | --- | --- |
| A1 | GitHub Actions: `biome check` + typecheck ×4 + `vitest --coverage` + build, on push/PR | S |
| A2 | Changesets: fixed versioning for the core packages, initial 0.1.0 changesets | S |
| A3 | `benchmarks/`: cold-start (MVP app) + autocannon HTTP overhead vs raw `node:http`; print vs budget; wire as a CI job with thresholds | M |
| A4 | `latticejs` meta-package re-exporting core/http/data (+cli as bin) | S |

### Track B — Phase 2 features

| Id | Work | Size |
| --- | --- | --- |
| B1 | **`latticejs-events`**: `event()` with DTO payloads, `EventBus`, `@OnEvent` + `defineHandler`, in-memory adapter, retry/backoff/DLQ, `EventNode`s + producer/consumer edges in the graph, `tx.onCommit`-based publish helper | L |
| B2 | **Health**: `healthModule()` in http — `/health`, `/health/live`, `/health/ready` aggregating every provider's `onHealthCheck` with per-check timeout; readiness flips false during `beforeApplicationShutdown` | S |
| B3 | **OpenAPI 3.1 document**: schema registry in the http plugin; assemble paths from RouteNodes + components from registered Dtos; serve `/openapi.json` (opt-in) and add `lattice openapi` | M |
| B4 | **Testing kit** (`latticejs-core/testing` or in data): `createTestApp(root, { overrides })` — provider overrides by token, request helper over a real port, auto-close | M |
| B5 | Outbox on top of B1 + database (`events.publish(e, { transaction })`) — start of phase 3 | M |

### Track C — Truth maintenance

| Id | Work | Size |
| --- | --- | --- |
| C1 | Rewrite `docs/packages/{core,http,data,cli}.md` from the implementation (the current ones describe impossible `@Inject`/`@Param` APIs) | L |
| C2 | Fix `00-overview.md` ADR/skill indexes; mark phase-1 plan superseded by this file | S |
| C3 | Keep `STATUS.md` current as tracks land | — |

### Sequencing

```text
A1 → A2 → A4          (one sitting; everything after is protected)
      ↘ A3            (benchmarks; independent once CI exists)
B1 ══════════════▶ B5 (events unblocks outbox)
B2, B3, B4            (independent, each builds on existing graph/hooks)
C1–C2                 (any time; before any public release)
```

**Recommended next build: A1–A2–A4 in one pass, then B1 (events).** Events is the last
identity pillar CANON names, everything in phase 3 (outbox, workflows, queues) stacks on it,
and B2/B3 are small enough to slot in alongside.

### Performance (measured 2026-08-23, local M-series)

Benchmarks exist now and gate honestly. Cold start **24.8 ms** against the 100 ms budget ✓.
HTTP overhead vs raw `node:http` (same per-request work, incl. serialization):

| Scenario | raw | lattice | overhead | fastify (reference) |
| --- | --- | --- | --- | --- |
| echo (26 B) | 75.0k req/s | 50.6k | **32.6%** | 10.7% |
| payload (~2 KB) | 45.3k | 35.6k | **21.4%** ✗ budget 15% | 0.4% |

Was 61.6% before the hot-path work (per-request abort DOMException, closure-per-method
logger children, 3 entropy syscalls/request, char-wise path normalization, eager scopes).
The Fastify reference proves 15% is reachable, so the budget stands and the CI bench job is
`continue-on-error` until the gap closes. Known remaining costs, by profile: async/microtask
chain depth (~8% of busy), AsyncLocalStorage frame, per-request header validation, composed
stage closures.

- [ ] **A5** Close the payload gap to <15% (profile-driven; candidates above)

### Release gate for 0.1.0-alpha

- [ ] Track A complete, CI green on main
- [ ] B2 health endpoints (deploy targets need probes)
- [ ] C1 docs no longer contradict the code
- [ ] Benchmarks print numbers against both CANON budgets
