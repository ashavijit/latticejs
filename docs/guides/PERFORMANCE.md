# LatticeJS Performance Guide and Budget

The numbers LatticeJS must hit, the benchmark suite that measures them, the CI gate that defends them, and the hot-path rules that make them reachable.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

> Budgets originate in [CANON §16](../CANON.md#16-quality-bars-non-negotiable). This document
> elaborates them into per-operation targets, a suite layout and a measurement protocol. Where the
> two disagree, CANON wins.
>
> Related: [Framework guide](./FRAMEWORK-GUIDE.md) · [Architecture](../plan/01-architecture.md) ·
> [Repo structure](../plan/07-repo-structure.md) · [Core spec](../packages/core.md) §17 ·
> [HTTP spec](../packages/http.md) §16 · [Deployment guide](./deployment.md).

---

## 1. The budget

Two numbers are the public contract. Everything else is a sub-budget that exists so a regression can
be localized instead of argued about.

| # | Budget | Value | Subject | Benchmark | CI |
| --- | --- | --- | --- | --- | --- |
| B1 | **Cold start** | **< 100 ms** | `examples/rest-api` (12 modules, 87 providers, 42 routes) | `benchmarks/cold-start.bench.ts` | hard fail |
| B2 | **HTTP overhead vs raw adapter** | **< 15%** | `hello-json` and `param-2` scenarios | `benchmarks/http-overhead.bench.ts` | hard fail |
| B3 | DI resolve, singleton, p99 | **< 1 µs** | `resolveSync(Token)` after bootstrap | `benchmarks/di-resolve.bench.ts` | hard fail |
| B4 | Graph build | **< 3 ms per 100 providers** (linear to 1 000) | phases 2–4 | `benchmarks/graph-build.bench.ts` | hard fail |
| B5 | Graph validate | < 1 ms per 100 providers | phase 4 alone | `benchmarks/graph-build.bench.ts` | hard fail |
| B6 | Request scope create + dispose | < 5 µs | one request container, lazily allocated | `benchmarks/request-scope.bench.ts` | warn |
| B7 | Graceful shutdown, idle app | < 50 ms | `app.close()` on `examples/rest-api` | `benchmarks/shutdown.bench.ts` | warn |
| B8 | In-memory event round trip, p99 | < 50 µs | one handler, `emit()` | `benchmarks/events.bench.ts` | warn |
| B9 | `graphFromJSON` (prebuilt path) | < 3 ms | 1 000 providers | `benchmarks/graph-build.bench.ts` | warn |

### 1.1 B1 decomposed — where the 100 ms goes

Measured on `examples/rest-api`, Node 22, warm page cache, discovery path (`lattice dev`):

| Phase | Budget | Actual target | Notes |
| --- | --- | --- | --- |
| Module load (`import` of user code + core) | 22 ms | — | The largest single item, and the reason core has zero runtime deps |
| 1 Load | 8 ms | 3 ms | Root module resolution, option normalization |
| 2 Collect metadata | 12 ms | 9 ms | BFS over imports, decorator harvest, plugin `setup()` |
| 3 Build graph | 10 ms | 8 ms | Id assignment, lowering, edge derivation |
| 4 Validate | 6 ms | 5 ms | Eight validators + freeze |
| 5 Instantiate singletons | 20 ms | 17 ms | Topological, siblings in parallel |
| 6 Init modules | 15 ms | 11 ms | `onModuleInit` → `onModuleReady` |
| 9 Ready → serve | 10 ms | 8 ms | Router build, route compile, `listen()` |
| **Total** | **103 ms ceiling** | **87 ms** | Phases 7–8 are I/O and excluded |

Phases 7 (adapter connect) and 8 (migrations) are **excluded from B1** because they measure the
network, not the framework. They are budgeted separately as timeouts (5 s connect, unbounded
migration) and surfaced in `lattice dev --timings`.

### 1.2 B2 decomposed — per-scenario overhead

Every scenario is measured against the same adapter serving the same bytes with no framework. From
[HTTP spec §16.1](../packages/http.md):

| Scenario | What it isolates | Budget | Gate |
| --- | --- | --- | --- |
| `hello-json` — `GET /` → `{"hello":"world"}` | dispatch floor: match + context + handler + serialize | ≤ 15% | hard fail |
| `param-2` — `GET /users/:id/posts/:postId` | radix matching with two params | ≤ 15% | hard fail |
| `validated-body` — `POST /users`, 6-field DTO | body decode + compiled validation | ≤ 22% | hard fail |
| `serialized-out` — `GET /users/:id`, 12-field response DTO | allowlist serialization | ≤ 18% | hard fail |
| `full-pipeline` — guard + rate limit + stubbed transaction + DTO both ways | the whole spine | ≤ 30% | warn, tracked |

The 15% figure is the contract for the two scenarios that measure *the framework's own cost*. The
larger budgets buy real work the raw baseline is not doing at all — validation, allowlist
serialization. They are tracked so regressions are visible, not to soften the headline number. **Do
not quote `full-pipeline` as "LatticeJS overhead" anywhere public.**

Overhead formula, used everywhere:

```text
overhead = (rawRps − latticeRps) / rawRps
```

---

## 2. The benchmark suite

### 2.1 Layout

```text
benchmarks/
├── package.json                     private; deps: autocannon, mitata, tsx
├── harness/
│   ├── runner.ts                    warmup, repeats, percentile math, JSON emit
│   ├── env.ts                       captures hardware/OS/Node/flags into every result
│   └── report.ts                    human table + machine JSON, same data
├── cold-start.bench.ts              B1  · child-process, N=30, phase timings
├── http-overhead.bench.ts           B2  · autocannon, 4 servers × 5 scenarios
├── di-resolve.bench.ts              B3  · mitata, 5 scopes
├── graph-build.bench.ts             B4 B5 B9 · mitata, 10/100/1000 providers
├── request-scope.bench.ts           B6  · mitata
├── shutdown.bench.ts                B7  · child-process
├── events.bench.ts                  B8  · mitata
├── router.bench.ts                  radix match, 10/100/1000 routes
├── dto.bench.ts                     parse + serialize vs zod/valibot (informational)
├── servers/
│   ├── raw-node.ts                  node:http, hand-written switch, no framework
│   ├── raw-fastify.ts               fastify, no framework
│   ├── lattice-node.ts              LatticeJS on the built-in Node adapter
│   ├── lattice-fastify.ts           LatticeJS on @latticejs/adapter-fastify
│   ├── nest-express.ts              comparison only, never a gate
│   └── nest-fastify.ts              comparison only, never a gate
├── fixtures/
│   ├── gen-app.ts                   synthesises an app with N modules/providers/routes
│   └── rest-api → ../examples/rest-api
├── baselines/main.json              committed; what the regression job compares against
└── RESULTS.md                       last published run, with the §8 methodology block
```

### 2.2 What each benchmark measures, exactly

| File | Measures | Method | Reports |
| --- | --- | --- | --- |
| `cold-start.bench.ts` | Wall time from process spawn to `/health/ready` returning 200 | 30 fresh child processes, first 5 discarded; `--timings` JSON parsed from stdout for the per-phase split | p50, p95, per-phase medians |
| `http-overhead.bench.ts` | Throughput and latency of the 5 scenarios on 4 servers | autocannon, 5 s warmup discarded, 3 × 30 s at 100 connections, pipelining 1 | median of the 3 runs' p50 rps; p99 latency alongside |
| `di-resolve.bench.ts` | `resolveSync`/`resolve` for each of the 5 scopes, from a container of 1 000 tokens | mitata, auto-calibrated iterations | p50, p99, ops/s |
| `graph-build.bench.ts` | `collectMetadata` / `buildGraph` / `validateGraph` / `graphToJSON` / `graphFromJSON` at 10, 100 and 1 000 providers | mitata over generated fixtures | ms per operation, plus ms-per-100-providers derived |
| `request-scope.bench.ts` | Create + dispose one request container, with and without a request-scoped resolve | mitata | p50, p99, allocations |
| `shutdown.bench.ts` | `SIGTERM` → process exit on an idle app | 20 child processes | p50, p95 |
| `events.bench.ts` | `emit()` → handler completion, in-memory bus, 1 and 10 handlers | mitata | p50, p99 |
| `router.bench.ts` | `match(method, path)` on 10/100/1 000 routes, hit and miss | mitata | ns per match |
| `dto.bench.ts` | `parse`/`safeParse`/`serialize` vs zod and valibot on the same schema | mitata | ops/s — **informational, never a gate** |

`gen-app.ts` is the reason the suite scales: it emits a synthetic application with a fixed
module/provider/route ratio and a deterministic dependency shape, so "1 000 providers" means the same
thing on every run and on every machine.

### 2.3 Running it

```bash
pnpm bench                                  # everything, ~6 min, writes benchmarks/results.json
pnpm bench:cold-start
pnpm bench:http                             # all four servers, all five scenarios
pnpm bench:http --scenario=hello-json       # one scenario
pnpm bench:http --scenario=hello-json --profile   # + CPU profile and allocation report
pnpm bench:micro                            # every mitata suite
pnpm bench:compare                          # results.json vs baselines/main.json
pnpm bench --update-baseline                # rewrites baselines/main.json (see §3.3)
```

Local runs are for *direction*, not for numbers you publish. Before you trust a local delta:

```bash
sudo cpupower frequency-set -g performance   # Linux: pin the governor
export UV_THREADPOOL_SIZE=8
export NODE_OPTIONS='--max-semi-space-size=64'
# close everything else, run on AC power, no VMs, no containers sharing the CPU
```

On a laptop, treat anything under 5% as noise. On the CI runner class, under 8%.

---

## 3. The CI regression gate

### 3.1 When it runs

The `bench` job (budget: 6 min) runs on **pushes to `main`** and on **PRs labelled `perf`**. It does
not run on every PR, because a shared runner gives ±8% noise and a gate that cries wolf gets disabled
by the team within a month — which is strictly worse than a slightly permissive one.

Every PR still gets the cheap half: `cold-start.bench.ts` and `graph-build.bench.ts` run in the
`test` job, because they are deterministic single-process measurements that survive a noisy runner.

### 3.2 Thresholds

| Condition | Result |
| --- | --- |
| Cold start ≥ 100 ms | **fail** — B1 is a CANON bar |
| HTTP overhead ≥ 15% on `hello-json` or `param-2` | **fail** — B2 is a CANON bar |
| Any scenario over its per-scenario budget (§1.2) | **fail** |
| Any metric > 5% worse than `baselines/main.json` | **fail**, but only after **two consecutive** failing runs |
| Any metric 3–5% worse | **warn**, posted as a PR comment, does not block |
| Any metric > 3% better | **fail** unless `baselines/main.json` is updated in the same commit |
| p99 latency > 10% worse at equal throughput | **fail** |

The "improvement fails until you update the baseline" rule looks pedantic and is the most valuable
line in this section: it is what stops the baseline drifting upward silently and swallowing the next
regression.

### 3.3 How a regression is reported

```text
❌ benchmark regression — 2 metrics worse than baselines/main.json

  metric                          baseline      current     delta    budget
  ──────────────────────────────  ──────────  ──────────  ────────  ────────
  http/hello-json overhead            11.2%       17.4%    +6.2pp     < 15%   ❌ over budget
  http/hello-json p50 rps            48 210      44 015     −8.7%         —   ❌ > 5% worse
  di/resolve-singleton p99            0.71 µs     0.73 µs   +2.8%     < 1 µs  ✓
  cold-start p50                        87 ms       88 ms   +1.1%    < 100 ms ✓

  runner   ubuntu-24.04 / 4 vCPU / node 22.11.0 / --max-semi-space-size=64
  runs     3 × 30 s @ 100 conn, 5 s warmup discarded
  confirm  second run also failed (2/2) — this is not noise

  Diagnose:  pnpm bench:http --scenario=hello-json --profile
  Compare:   node --cpu-prof against origin/main and diff the flame graphs
  Artefacts: benchmarks/results.json, /tmp/prof/*.cpuprofile (uploaded)
```

The job uploads `results.json` and the CPU profiles as artefacts, always — including on success — so
the next regression has something to diff against.

### 3.4 When a regression is allowed

A regression may land when **all four** hold, stated in the PR description under a
`## Performance` heading:

1. The absolute number is still inside its budget in §1. A regression that breaks B1 or B2 is never
   allowed, whatever it buys.
2. The change buys something specific and named — a correctness fix, a security fix, or a feature
   with a linked issue. "Cleaner code" is not a purchase.
3. The cost is attributed: a profile or a micro-benchmark showing *which* operation got slower and
   by how much. "Probably the new validator" is not attribution.
4. `baselines/main.json` is updated in the same commit, and a follow-up issue is opened when the
   regression is intended to be temporary.

Anything else — including "we'll optimize it later" — is a rejected PR. Perf debt taken on this
codebase is never repaid, because the next contributor cannot tell which 3% was deliberate.

---

## 4. Hot path rules

The hot path is: **route match → pipeline → handler → serialize → write**, plus every DI resolve
inside it. Rules below are enforced in review and, where marked, by a benchmark.

### 4.1 Resolution caching

- Each container holds one `Map<TokenKey, unknown>`. Class and `token()` references are used as map
  keys directly; string tokens are interned once at graph build, so a lookup never allocates.
- **Singletons are constructed eagerly in phase 5.** This is what makes `resolveSync` legal on the
  request path: no per-token promise map, no double-construction lock, no microtask.
- The resolve path walks at most three containers: request → module → root. There is no proxy, no
  `Reflect` call, no property interception. Budget B3: < 1 µs p99.
- Controllers, guards and interceptors are resolved **once, at route compile time**, and captured in
  the compiled closure. A per-request `resolve()` for a singleton controller is a bug.

### 4.2 Precomputed pipelines

- `pipeline/compile.ts` folds `RouteNode.pipeline` into a **single nested closure at bootstrap**.
  The stage array does not exist at runtime: no per-request iteration, no `reduce`, no array copy.
- Stage inclusion is static. A route with no guards has no `authz` entry in `RouteNode.pipeline`, so
  the runtime never enters the stage. The MVP route is a straight line of five stages.
- Dispatch is `table[routeId]` — one property read from match to compiled chain.
- Compiled DTO validators come from `packages/data/src/dto/compile.ts` and are monomorphic functions,
  not schema-tree walkers.
- Static response headers (`content-type`, `server`) are pre-encoded buffers built once.

### 4.3 Per-request allocation

Target for `hello-json`: **one** `RequestContext`, **one** params object, **zero** intermediate
arrays. Asserted by an allocation-count assertion in `benchmarks/http-overhead.bench.ts`.

| Rule | Why |
| --- | --- |
| `ctx` has a fixed shape, set in one object literal | A spread or `Object.assign` makes it megamorphic and kills every inline cache downstream |
| `decorateContext` fields are installed at bootstrap as prototype accessors | A per-request property add changes the hidden class |
| The request container is **lazy** — the `Map` is not created until the first request-scoped resolve | Routes injecting only singletons pay nothing |
| Headers are a plain lowercase-keyed object, built lazily, never a `Proxy` | `ctx.request.header()` is a property read |
| One `AsyncLocalStorage.enterWith` per request, not per stage | ALS transitions are the single most expensive thing we do per request |
| One `try/finally` wrapping stages 6–14, not one per stage | `try/finally` inhibits some optimizations; nine of them is eight too many |
| No per-request `new RegExp`, no per-request closure creation outside the compiled chain | Both allocate and both defeat caching |
| Disposal is a reverse loop over an instance array, not a `Set` iteration with `delete` | Predictable, allocation-free |

Banned on the request path, enforced in review: spread on request objects, `Object.assign` into
`ctx`, `JSON.parse`/`stringify` round-trips a contract could do directly, `graph.routes.find(...)`,
`process.env` reads, and `await` on anything that is not real I/O.

### 4.4 The router

- Radix tree, built once at phase 9 from `RouteNode[]`, then read-only.
- Nodes are flat arrays with a first-byte `switch`, not `Map` lookups.
- **No backtracking.** Priority is resolved at build time — static beats parameter beats wildcard —
  so matching is a single downward walk. Ambiguity is a bootstrap error
  (`LATTICE_ROUTE_CONFLICT`), never a runtime disambiguation.
- Parameter constraints use a restricted regex dialect. Backreferences, lookaround and nested
  quantifiers are rejected at build with `LATTICE_ROUTE_UNSAFE_PATTERN` — that is both our ReDoS
  defence and our guarantee that a match is O(path length).
- Budget: `router.bench.ts` must show match cost flat (within 15%) from 10 to 1 000 routes.

### 4.5 Lazy adapter imports

- The default Node adapter is the only one bundled into `@latticejs/http`. Fastify, Express and Bun
  adapters are separate packages, loaded with `await import()` only when configured.
- `@latticejs/cli` loads `http`/`data`/`events` dynamically through
  `packages/cli/src/internal/optional-package.ts`. `lattice graph` in a core-only project must not
  pay for a package it does not use.
- OpenTelemetry is imported only inside `enableObservability()`. With observability off, the no-op
  recorder and tracer are monomorphic and add **0 allocations** on the request path — asserted by a
  mitata benchmark that must stay within noise of the uninstrumented baseline.
- Module-load time is roughly a quarter of the cold-start budget. Every top-level `import` in
  `packages/core/src/index.ts` is on the critical path of every LatticeJS process ever started.
  Treat adding one as a budget decision.

---

## 5. Build-time optimization, and the win it must deliver

`lattice build` moves bootstrap phases 2, 3 and 4 from every process start into one CI step, emitting
`graph.json`, `routes.json`, `providers.json`, `schemas.json`, `openapi.json` and `manifest.json`
([Architecture §8](../plan/01-architecture.md)).

### 5.1 The measured win it must justify

| Path | Phases 1–4 | Phases 5–9 | Total |
| --- | --- | --- | --- |
| `lattice dev` (discovery) | 36 ms | 51 ms | **87 ms** |
| `lattice start` (prebuilt) | 4 ms | 44 ms | **48 ms** |

**The threshold: the prebuilt path must cut total cold start by ≥ 40% on `examples/rest-api`, and
phases 1–4 by ≥ 85%.** `benchmarks/cold-start.bench.ts` asserts both. If a change erodes the win
below those figures, the feature stops paying for its own complexity — the correct response is to fix
the erosion or to write an ADR removing the prebuilt path, not to quietly lower the threshold.

Both paths are already under B1. The prebuilt path exists so that the bar still holds at 10× the
module count, where discovery is 360 ms and the prebuilt path is still ~50 ms.

### 5.2 What production skips

Beyond phases 2–4: DTO schema compilation (`schemas.json` holds compiled JSON Schema; validators are
built lazily on first use per route), OpenAPI generation, source-location capture, and the file
watcher.

### 5.3 Staleness is a hard error

```text
❌ LATTICE_GRAPH_STALE
   dist/manifest.json was built from a different source tree.
   built:   2026-08-21T18:04:11Z  checksum 9f1c…4a2e
   current:                       checksum b73d…0c81
   Fix: run `lattice build` before `lattice start`, or pass --no-prebuilt-graph.
```

Silently falling back to discovery would make a production start 4× slower than the number CI
measured — precisely the failure mode the feature exists to prevent. Never add a fallback here.

---

## 6. Memory

### 6.1 Budgets

| Metric | Budget | Subject | How |
| --- | --- | --- | --- |
| RSS after boot, before first request | < 60 MB | `examples/rest-api` | `process.memoryUsage()` in `cold-start.bench.ts` |
| Heap growth over 100 k requests | < 2 MB, and flat after the first 10 k | `hello-json` | soak mode, §6.3 |
| Retained per idle request scope | 0 bytes | any route | heap snapshot diff, §6.2 |
| `graph.json` size | < 400 KB | 1 000 providers | `graph-build.bench.ts` |

Steady-state heap must be *flat*, not merely bounded. A framework that grows 1 MB per 100 k requests
is a framework that pages at 3 a.m. on day nine.

### 6.2 Finding a leak

```bash
node --expose-gc --heapsnapshot-signal=SIGUSR2 benchmarks/servers/lattice-node.ts &
autocannon -c 100 -d 30 http://127.0.0.1:3000/          # settle
kill -USR2 $!                                            # snapshot A
autocannon -c 100 -d 120 http://127.0.0.1:3000/
kill -USR2 $!                                            # snapshot B
```

Load both into Chrome DevTools → Memory → **Comparison** view, sorted by *Delta*. What to look for,
in the order it usually bites:

1. **`RequestContext` instances retained.** Something captured `ctx` in a bootstrap-lived closure —
   almost always a stage that resolved a singleton *inside* the request closure instead of in
   `compile()`, or a logger `child()` stored on a long-lived object.
2. **Request-scoped instances retained.** `disposeRequestScope()` did not run, or a provider's
   `dispose()` threw and swallowed the rest of the loop. Disposal must be in a `finally` and must
   continue past a throwing disposer.
3. **Growing `Map`s.** Rate-limit buckets, idempotency keys, DTO validator caches keyed by anything
   request-derived. Every cache on the hot path needs a bound and an eviction policy, stated at the
   call site.
4. **Detached `AsyncLocalStorage` stores.** ALS retains the store for the whole async tree; an
   unawaited promise chain keeps it alive indefinitely. Every `enterWith` must be inside a scope that
   ends.
5. **Listener accumulation.** `process.on("SIGTERM")` or an adapter event registered per request
   rather than per application.

### 6.3 Soak mode

```bash
pnpm bench:soak --duration=30m --connections=100 --scenario=full-pipeline
```

Records RSS, heap used, external memory and event-loop delay every 10 s to
`benchmarks/soak-<timestamp>.json`. It runs nightly on `main`, not on PRs. A soak run must show heap
used flat within ±2 MB over the last 20 minutes; the report includes the linear-regression slope so
"flat" is a number, not an eyeball.

### 6.4 Allocation profiling

```bash
node --cpu-prof --heap-prof --heap-prof-dir=/tmp/prof benchmarks/servers/lattice-node.ts
pnpm bench:http --scenario=hello-json --profile     # wraps the above and diffs against baseline
```

The `--profile` mode prints the top 20 allocation sites with counts per 1 000 requests. Any site
above 3 allocations per request on `hello-json` needs a comment in the code explaining why, or it is
a bug.

---

## 7. Comparison methodology

Published numbers are a promise. These rules exist so that ours are reproducible by a sceptic with a
laptop and no goodwill toward us.

### 7.1 Non-negotiables

1. **Same hardware, same run, same process order.** Every server in a comparison runs on the same
   machine, in the same session, interleaved (round-robin by scenario, not all-of-A-then-all-of-B) so
   thermal drift hits everyone equally.
2. **Warmup is discarded, not averaged in.** 5 s of load per data point, thrown away. JIT tiering and
   inline-cache warmup are not part of steady-state throughput.
3. **Three runs of 30 s at 100 connections, pipelining 1.** The reported figure is the median of the
   three runs' p50 rps. Never a single run. Never a max.
4. **Report percentiles, not just means.** p50, p90, p99 latency alongside throughput. A framework
   that wins on mean and loses at p99 has lost.
5. **Publish the config.** Every server file used in a published comparison lives in
   `benchmarks/servers/` in this repo. If a number cannot be reproduced from a file in the repo, it
   does not get published.
6. **Publish the environment block**, verbatim, with every number (§7.4).
7. **Competitors are configured to their own documented best practice**, not to our convenience. If
   we are unsure, we ask upstream in an issue before publishing.
8. **No cherry-picking scenarios.** All five scenarios of §1.2 are published together, including the
   ones where we do worse.
9. **The load generator is never on the same core set as the server.** `taskset` the two apart, or
   run the generator on a second machine and say so.
10. **We never publish a comparison against an unreleased or unpinned competitor version.**

### 7.2 The competitor configurations

| Server | Version pin | Configuration | Notes |
| --- | --- | --- | --- |
| `raw-node` | Node 22.11.0 | `node:http`, hand-written `switch` on method+path, `JSON.stringify` inline, no logging | The B2 baseline. Deliberately the fastest honest thing you can write. |
| `raw-fastify` | fastify 5.x pinned in `benchmarks/package.json` | `logger: false`, default JSON serializer, no schema | Baseline for the Fastify adapter |
| `lattice-node` | this commit | built-in Node adapter, no observability, no rate limit, production `NODE_ENV`, prebuilt graph | The number we publish |
| `lattice-fastify` | this commit | `@latticejs/adapter-fastify`, otherwise identical | |
| `nest-express` | Nest 11.x pinned | `NestFactory.create`, `logger: false`, `ValidationPipe` **only** in `validated-body` | Comparison only. Never a CI gate. |
| `nest-fastify` | Nest 11.x pinned | `FastifyAdapter`, same as above | Comparison only. |

Notes that must appear next to any published Nest comparison:

- Nest is measured with its logger disabled, matching our own configuration. Measuring a competitor
  with default logging on and calling the difference "framework overhead" is dishonest.
- `validated-body` is the only scenario where `ValidationPipe` / our validation stage is enabled, on
  both sides, with schemas of equal field count and equal strictness.
- Nest with `emitDecoratorMetadata` is Nest's documented default and we do not disable it — but we
  say so, because it is part of why the numbers differ, and readers deserve the mechanism rather than
  a scoreboard.

### 7.3 Node flags

Identical for every server in a comparison:

```bash
NODE_ENV=production
NODE_OPTIONS='--max-semi-space-size=64'
UV_THREADPOOL_SIZE=8
```

`--max-semi-space-size=64` reduces scavenge frequency for allocation-heavy request paths. It helps
every framework in the matrix; applying it to ours only would be cheating.

### 7.4 The environment block

Every published table carries this, generated by `benchmarks/harness/env.ts`:

```text
Environment
  CPU        AMD EPYC 7763, 4 vCPU pinned (taskset 0-3), governor=performance, SMT off
  Memory     16 GB
  OS         Ubuntu 24.04.1 LTS, kernel 6.8.0
  Node       22.11.0
  Flags      NODE_ENV=production NODE_OPTIONS=--max-semi-space-size=64 UV_THREADPOOL_SIZE=8
  Load gen   autocannon 8.x on cores 4-7, loopback
  Protocol   5 s warmup discarded · 3 × 30 s · 100 connections · pipelining 1
  Reported   median of 3 runs' p50 rps; p50/p90/p99 latency alongside
  Commit     <sha>   Date <ISO 8601>
  Reproduce  pnpm bench:http --scenario=<name>
```

### 7.5 How we talk about the results

- Say "on this hardware, with this config, at this commit". Never "X is N% faster than Y".
- Quote the overhead-vs-raw-adapter number, not the absolute rps. Absolute rps is a property of the
  machine; overhead is a property of the framework.
- When we lose, publish it with the same prominence, and open an issue.
- `benchmarks/RESULTS.md` holds the last published run and is regenerated, never hand-edited.

---

## 8. Acceptance criteria

- [ ] All nine budgets in §1 have a benchmark file that emits a machine-readable result.
- [ ] `benchmarks/baselines/main.json` is seeded from the first green `main` run and rewritten by an
      automated commit on every subsequent green `main` run.
- [ ] `pnpm bench:compare` exits non-zero on any condition in §3.2 and prints the §3.3 report shape.
- [ ] `benchmarks/harness/env.ts` output is embedded in `results.json` on every run.
- [ ] `hello-json` and `param-2` measure under 15% overhead against `raw-node` on the CI runner class.
- [ ] Cold start of `examples/rest-api` is under 100 ms via `lattice dev --timings`, and under 55 ms
      via `lattice start` with a prebuilt graph.
- [ ] `router.bench.ts` shows match cost flat within 15% from 10 to 1 000 routes.
- [ ] The observability-disabled request path allocates zero additional objects versus the
      uninstrumented baseline.
- [ ] A 30-minute soak on `full-pipeline` shows heap-used regression slope within ±2 MB.
- [ ] Every server referenced in a published comparison exists in `benchmarks/servers/` at the
      published commit.

---

## 9. See also

- [CANON §16](../CANON.md#16-quality-bars-non-negotiable) — the two headline bars
- [Framework guide](./FRAMEWORK-GUIDE.md) — request/bootstrap call stacks, `LATTICE_DEBUG`, profiling
- [Architecture §8](../plan/01-architecture.md) — the build-time/runtime split in full
- [Repo structure §7](../plan/07-repo-structure.md) — the CI job matrix the `bench` job lives in
- [Core spec §17](../packages/core.md) — DI and graph performance notes
- [HTTP spec §16](../packages/http.md) — per-scenario budgets and where they go
- [Deployment guide](./deployment.md) — `lattice build` in a container, health probes, start-up order
