---
name: lattice-test-suite
description: Use when writing, fixing, or reviewing tests in the LatticeJS repo — "write a test", "add unit tests", "test this provider/route/module", "vitest", "createTestApp", "override a provider in a test", "graph parity / dual-API equivalence test", "adapter conformance suite", "snapshot test", "coverage is failing", "run a single test", "how do I run tests for one package". Picks the pyramid layer, gives the Vitest patterns and fixtures used here, the exact run commands, snapshot policy and per-package coverage bars.
---

# Write tests for LatticeJS

Quality bars are [`docs/CANON.md`](../../../docs/CANON.md) §16. Per-work-package test lists live in
[`docs/plan/03-phase-1-mvp.md`](../../../docs/plan/03-phase-1-mvp.md) and
[`docs/plan/04-phase-2.md`](../../../docs/plan/04-phase-2.md) — check whether your test is already
specified there before inventing one.

## Step 1 — Pick the layer

| Change | Layer | Location | Notes |
| --- | --- | --- | --- |
| A pure function (`tokenKey`, `topo-sort`, a DTO combinator) | Unit | `packages/<pkg>/test/<area>/<file>.test.ts` | No app, no container. Fastest, most of the suite lives here |
| A DI/graph/validation rule | Graph unit | `packages/core/test/graph/…` | Build a fixture module tree, assert on `ApplicationGraph`, never on private fields |
| Anything crossing a module boundary or a lifecycle hook | Integration | `packages/<pkg>/test/integration/…` | `Application.create()` (phase 1) or `createTestApp()` (phase 2+), `listen: false` |
| A route end to end | HTTP integration | `packages/http/test/integration/…` | `httpTestClient(app)`, no socket |
| A new capability with two authoring forms | **Parity** | `packages/core/test/acceptance/graph-equivalence.test.ts` + a fixture dir | Mandatory, see Step 4 |
| A new adapter | Conformance | `adapters/<name>/test/conformance.test.ts` | Import the shared suite, see Step 5 |
| A perf claim | Benchmark, not a test | `benchmarks/` | Never assert wall-clock timing inside Vitest |

Two hard rules: **every bug fix ships with a regression test** that fails on the parent commit, and
**a test that needs a running Postgres/Redis/Kafka is an integration test gated on a CI service**,
never a unit test.

Test files are `packages/<pkg>/test/**/*.test.ts` — the path every work package in the phase plans
names. The root `vitest.config.ts` `include` glob must therefore read
`packages/*/test/**/*.test.ts`; if it still says `tests/`, fix that one line rather than putting
files in the wrong directory.

## Step 2 — Commands

```bash
pnpm test                                              # whole workspace, one run
pnpm vitest run packages/core/test/di/container-singleton.test.ts   # one file
pnpm vitest run packages/core                          # one package
pnpm vitest run -t "disposes in reverse init order"    # one test by name
pnpm vitest watch packages/data/test/dto               # watch one area
pnpm test:coverage                                     # coverage + thresholds
pnpm vitest run --coverage packages/core               # coverage for one package
pnpm vitest run -u packages/core/test/errors           # update snapshots, one area only
```

Never run `pnpm vitest -u` across the workspace. Snapshot updates are reviewed diffs, not sweeps.

## Step 3 — Vitest patterns used here

```ts
import { describe, expect, it, vi } from "vitest"
import { Application, defineModule, defineService, token } from "@latticejs/core"

const CLOCK = token<() => Date>("CLOCK")

describe("UserService", () => {
  it("resolves through the module boundary", async () => {
    const UserService = defineService({
      name: "UserService",
      inject: [CLOCK],
      factory: (now: () => Date) => ({ createdAt: () => now().toISOString() }),
    })

    const UserModule = defineModule({
      name: "users",
      providers: [{ provide: CLOCK, useValue: () => new Date("2026-08-22T00:00:00Z") }, UserService],
      exports: [UserService],
    })

    const app = await Application.create(defineModule({ name: "app", imports: [UserModule] }))
    expect(app.resolve(UserService).createdAt()).toBe("2026-08-22T00:00:00.000Z")
    await app.close()
  })
})
```

House rules:

- **Always `await app.close()`** — in `afterEach` if more than one test boots an app. A leaked app
  keeps timers and signal handlers alive and turns an unrelated suite red.
- **Never inject a real clock, random source, or `process.env`.** Provide them as tokens
  (`CLOCK`, `UUID`) and override in tests. `vi.useFakeTimers()` only for timeout/backoff logic.
- **Assert on public surface**: `app.graph`, `app.resolve()`, the wire-format error body. Reaching
  into `src/internal/` from a test is a review rejection — if a behaviour is untestable publicly,
  the API is wrong.
- **Error tests assert code and fix line**, not the message prose:
  `expect(err.code).toBe("LATTICE_SCOPE_WIDENING")` plus
  `expect(err.diagnostic.fix).not.toBe("")`. Every diagnostic must carry a populated `fix`.
- **Type-level assertions** use `expectTypeOf` from Vitest — required for `Infer<>`,
  `exactOptionalPropertyTypes` behaviour, and any change to a public generic.
- **No `any` in tests either.** Use `unknown` and a narrowing helper such as `isAppError`.
- Fixtures are real modules under `packages/<pkg>/test/fixtures/<case>/`, not object literals built
  inline across three files.

## Step 4 — The dual-API graph parity test (mandatory for every capability)

CANON §4: both authoring styles must produce identical graph nodes. Every feature ships its parity
case in the same PR — this is the single test that proves the architecture holds.

1. Add a fixture directory `packages/core/test/fixtures/equivalence/<case>/` containing
   `decorated.ts`, `declarative.ts` and the golden `expected-graph.json`.
2. The two files must describe the same app, with identical `name`/`path` values — ids derive from
   those, never from class identity or declaration order.
3. `packages/core/test/acceptance/graph-equivalence.test.ts` picks the directory up automatically.

```ts
// packages/core/test/fixtures/equivalence/tenant-scope/declarative.ts
import { defineModule, defineService, Scope, token } from "@latticejs/core"

const TENANT_DB = token<{ query(sql: string): Promise<unknown> }>("TENANT_DB")

export const root = defineModule({
  name: "tenants",
  providers: [
    { provide: TENANT_DB, useFactory: () => ({ query: async () => [] }), scope: Scope.Tenant },
    defineService({ name: "TenantService", inject: [TENANT_DB], factory: (db) => ({ db }) }),
  ],
})
```

```ts
// packages/core/test/fixtures/equivalence/tenant-scope/decorated.ts
import { Injectable, Module, Scope, token } from "@latticejs/core"

const TENANT_DB = token<{ query(sql: string): Promise<unknown> }>("TENANT_DB")

@Injectable({ deps: [TENANT_DB] })
class TenantService {
  constructor(private readonly db: { query(sql: string): Promise<unknown> }) {}
}

@Module({
  name: "tenants",
  providers: [
    { provide: TENANT_DB, useFactory: () => ({ query: async () => [] }), scope: Scope.Tenant },
    TenantService,
  ],
})
export class root {}
```

The driver asserts three things, in this order: string equality of
`serializeGraph(buildGraph(...))` between the two forms; byte equality against the committed
`expected-graph.json`; and 20 repeated builds of the decorated form producing 20 identical strings.
A PR that changes graph output updates the golden files in the same commit — that diff is the
review artefact.

## Step 5 — Adapter conformance suites

An adapter is tested by the package that owns the interface, not by itself:

| Interface | Suite |
| --- | --- |
| `HttpAdapter` | `packages/http/test/adapter/conformance.ts` (22 assertions) |
| `EventTransport` | `packages/events/test/conformance/transport.spec.ts` |
| `DatabaseAdapter` | `packages/data/test/conformance/database.spec.ts` (31 assertions) |
| `CacheAdapter` | `packages/data/test/conformance/cache.spec.ts` |

The suite is a function exported from the owning package's test tree; the adapter calls it with a
factory. Adapter-specific tests are additions, never replacements. When you add an assertion to a
suite, run every adapter that consumes it in the same PR — a suite change that leaves an adapter red
is a broken main branch, so either fix the adapters or ship the assertion behind the next version.

## Step 6 — Testing kit (phase 2 onward)

`createTestApp` and friends ship as subpaths of the existing packages — `@latticejs/core/testing`,
`@latticejs/http/testing`, `@latticejs/data/testing`, `@latticejs/events/testing`. There is no
`@latticejs/testing` package (CANON §2).

```ts
import { createTestApp, expectGraphsEqual, override } from "@latticejs/core/testing"
import { httpTestClient } from "@latticejs/http/testing"

const app = await createTestApp(AppModule, {
  overrides: [
    override(Mailer).useValue({ send: vi.fn() }),
    override(UserRepository).useClass(InMemoryUserRepository),
  ],
  listen: false,
})

const res = await httpTestClient(app).post("/users").json({ name: "Avijit", email: "a@example.com" })
expect(res.status).toBe(201)
await app.close()
```

- Overrides are applied to the graph **before validation**, so an override that widens a scope fails
  the test exactly as it would fail production. Do not work around that; fix the scope.
- `override()` on a token nothing provides throws `LATTICE_OVERRIDE_UNKNOWN_TOKEN`. A typo'd
  override that silently no-ops is the classic dead test.
- Use `withRequestContext()` to exercise Request-scoped providers rather than stubbing `ctx`.
- Until phase 2 lands, integration tests use `Application.create()` directly and close in `afterEach`.

## Step 7 — Snapshot policy

Snapshots are allowed for exactly four things: rendered diagnostics, CLI output blocks
(`lattice doctor`, `routes`, the boot banner), generated JSON Schema, and `graph.json` goldens.

Everything else is an explicit assertion. Rules: inline snapshots (`toMatchInlineSnapshot`) for
anything under ~15 lines so the expected value is reviewable in the diff; no snapshot may contain a
timestamp, a port, an absolute path, a heap address or an ANSI escape — normalize them in the test;
a snapshot update in a PR needs a sentence in the description saying why the output changed.

## Step 8 — Coverage bars

| Package | Lines | Enforced by |
| --- | --- | --- |
| `@latticejs/core` | 90% | `vitest.workspace.ts` per-project threshold |
| `@latticejs/data` | 90% | same |
| `@latticejs/http`, `events`, `devtools`, `cli` | 80% | same |
| `adapters/*` | 80% | same |

`index.ts` re-export files and `*.d.ts` are excluded from coverage; `src/internal/` is **not** — it
runs in production, so it is measured. If a file cannot reach the bar because it is unreachable
without a real broker, gate the suite on the CI service rather than lowering the threshold. Lowering
a threshold requires the same justification as a CANON change, in the PR description.

## Checklist

- [ ] Layer chosen from the Step 1 table; the test lives at `packages/<pkg>/test/…`.
- [ ] Bug fix? A regression test that fails on the parent commit is included.
- [ ] New capability? Its dual-API parity fixture and golden graph are in the same PR.
- [ ] New adapter or interface assertion? The conformance suite runs and every consumer is green.
- [ ] No `any`; type-level claims covered by `expectTypeOf`.
- [ ] Every booted app is closed; no leaked timers, no cross-test singleton state.
- [ ] Clock/random/env injected as tokens, not read from the ambient environment.
- [ ] Snapshots limited to the four allowed categories and free of volatile values.
- [ ] `pnpm vitest run <package>` and `pnpm test:coverage` both green at the package's bar.
