# Testing Strategy

How LatticeJS tests itself: the layers, the tooling, the conventions, the coverage gates, and the exact obligations attached to each kind of contribution.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. The one rule

**A framework is tested through its public API, against its own intermediate representation.**

We do not test private class internals. We assert on two things: the
[Application Graph](../plan/01-architecture.md) that bootstrap produces, and the observable
behaviour of a booted application. Everything else — container internals, the radix tree's node
splitting, the schema compiler's closure layout — is an implementation detail we are free to
rewrite, and a test that pins it down is a liability that will be deleted in review.

The corollary: if a behaviour is hard to test, it is usually because it is not represented in the
graph. Fix the representation, not the test.

Related: [CODEGUIDE](./CODEGUIDE.md) · [Contributing](./CONTRIBUTING.md) ·
[Release](./RELEASE.md) · [CANON §16](../CANON.md#16-quality-bars-non-negotiable)

---

## 1. The pyramid for a framework

A framework's pyramid is not an application's pyramid. Our "unit" layer is unusually large because
the container, the graph validator, the router and the schema core are algorithmic and cheap to
test exhaustively. Our "e2e" layer is unusually small because the examples exist mainly to prove
that the packaging works.

```text
                          ┌──────────────────────────┐
                          │  bench-as-test    ~12    │  budget assertions, CI-gated
                          ├──────────────────────────┤
                          │  e2e (examples)   ~25    │  real socket, real process
                        ┌─┴──────────────────────────┴─┐
                        │  contract / conformance ~180  │  one suite, every adapter
                      ┌─┴───────────────────────────────┴─┐
                      │  integration (booted app)  ~350    │  createTestApp, no socket
                  ┌───┴────────────────────────────────────┴───┐
                  │  unit (container · graph · router · schema) │  ~1600
                  └─────────────────────────────────────────────┘
```

| Layer | What it covers | Boots an app? | Per-test budget | Where it lives |
| --- | --- | --- | --- | --- |
| **Unit** | Container resolution, scope caching, cycle detection, graph builder/validator, radix router matching, schema parse/serialize, config env parsing, error shapes, CLI argument parsing and renderers | No | **< 5 ms** | `packages/*/src/**/*.test.ts` |
| **Integration** | A real `Application` built from a real module tree: lifecycle order, pipeline order, request handling, DI across module boundaries, doctor rules over a real graph | Yes, `listen: false` | **< 80 ms** | `packages/*/tests/**/*.test.ts` |
| **Contract** | The conformance suites every adapter must pass, run once per adapter | Yes | **< 250 ms** | `adapters/*/tests/conformance.test.ts` |
| **E2E** | `examples/*` built, started on a real port, exercised over HTTP, shut down on `SIGTERM` | Yes, real socket | **< 5 s** | `examples/*/tests/e2e.test.ts` |
| **Bench-as-test** | Cold start, HTTP overhead, validation throughput, graph build time — asserted against the budgets in [CANON §16](../CANON.md#16-quality-bars-non-negotiable) | Varies | **< 60 s** | `benchmarks/**/*.bench.test.ts` |
| **Types** | `expectTypeOf` assertions on `Infer<>`, token typing, no `any` in the public surface | No | n/a | `packages/*/tests/**/*.test-d.ts` |

Whole-suite budget: `pnpm test` on a clean Turborepo cache must finish in **under 5 minutes** on
the CI runner (the `test` job budget in
[repo structure §7](../plan/07-repo-structure.md#7-ci-pipeline)). If a new layer pushes past that,
the fix is parallelism and fake I/O, not deleting assertions.

### 1.1 What each unit target owes

| Target | Non-negotiable coverage |
| --- | --- |
| **Container** | All five scopes × all five provider forms; the 25-cell scope-dependency matrix; `useExisting` aliasing; conditional `when`/`cases` for hit, miss and unset env; async factory ordering; disposal order on close |
| **Graph** | `JSON.stringify` round-trip with zero functions and zero class references; node id stability (`module:users`, `provider:users/UserService`, `route:GET /users/:id`, `event:UserCreated`); frozen after bootstrap (mutation throws); cycle path reporting including both module boundaries; scope-widening detection *before* instantiation |
| **Router** | Static vs param vs wildcard precedence; trailing slash normalisation; percent-decoding; 404 vs 405 distinction; route metadata present in the graph with **no adapter bound** |
| **Schema** | Every combinator's accept and reject set; `parse` throws `VALIDATION_FAILED` / 422 with a `details` array; `safeParse` never throws; `jsonSchema()` validates against draft 2020-12; `fromStandardSchema()` against zod, valibot and arktype |

---

## 2. Vitest setup

[CANON §15](../CANON.md#15-toolchain--fixed) fixes the runner: **Vitest**, never `node:test`.

### 2.1 Workspace

Vitest projects give each layer its own timeout, environment and include glob, and let CI run one
layer without the others.

```ts
// vitest.workspace.ts
import { defineWorkspace } from "vitest/config"

export default defineWorkspace([
  {
    test: {
      name: "unit",
      include: ["packages/*/src/**/*.test.ts"],
      environment: "node",
      testTimeout: 2_000,
      retry: 0,
    },
  },
  {
    test: {
      name: "integration",
      include: ["packages/*/tests/**/*.test.ts"],
      environment: "node",
      testTimeout: 10_000,
      retry: 0,
      pool: "forks",
      poolOptions: { forks: { singleFork: false } },
    },
  },
  {
    test: {
      name: "conformance",
      include: ["adapters/*/tests/**/*.test.ts"],
      environment: "node",
      testTimeout: 30_000,
      retry: 0,
    },
  },
  {
    test: {
      name: "e2e",
      include: ["examples/*/tests/**/*.test.ts"],
      environment: "node",
      testTimeout: 60_000,
      retry: 0,
      fileParallelism: false,
    },
  },
  {
    test: {
      name: "bench",
      include: ["benchmarks/**/*.bench.test.ts"],
      environment: "node",
      testTimeout: 300_000,
      retry: 0,
    },
  },
])
```

`retry: 0` in every project is deliberate and is enforced by review — see §9.

### 2.2 Root config and coverage

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "lcov"],
      include: ["packages/*/src/**/*.ts"],
      exclude: [
        "packages/*/src/**/index.ts",
        "packages/*/src/**/*.d.ts",
        "packages/*/src/**/*.test.ts",
        "packages/*/src/testing/**",
      ],
      thresholds: {
        // CANON §16: 90% lines on core and data, 80% everywhere else.
        "packages/core/src/**": { lines: 90, functions: 90, statements: 90, branches: 85 },
        "packages/data/src/**": { lines: 90, functions: 90, statements: 90, branches: 85 },
        "packages/http/src/**": { lines: 80, functions: 80, statements: 80, branches: 75 },
        "packages/events/src/**": { lines: 80, functions: 80, statements: 80, branches: 75 },
        "packages/devtools/src/**": { lines: 80, functions: 80, statements: 80, branches: 75 },
        "packages/cli/src/**": { lines: 80, functions: 80, statements: 80, branches: 75 },
        autoUpdate: false,
      },
    },
  },
})
```

Notes that matter:

- `src/testing/**` is excluded from coverage measurement but **not** from testing. The kit is
  itself covered by tests in `packages/*/tests/testing-kit/*.test.ts`; measuring it against the
  same bar would let helper code inflate `core`'s number.
- `index.ts` is excluded because it contains re-exports only ([CANON §18](../CANON.md#18-naming-and-style-rules)).
  A non-trivial `index.ts` is a lint failure, not a coverage problem.
- `autoUpdate: false`. Thresholds are ratcheted by a human in a PR, never by the tool.

### 2.3 Commands

```bash
pnpm test                        # everything, once
pnpm test --project unit         # one layer
pnpm test:watch                  # vitest watch, unit + integration
pnpm test:coverage               # gates locally exactly as CI gates
pnpm vitest run packages/core    # one package
pnpm vitest run -t "scope widening"  # one test by name
```

---

## 3. Naming and location — colocated, with one exception

**Decision: unit tests are colocated as `<subject>.test.ts` beside the file they test. Every other
layer lives in the package's `tests/` directory.**

The mechanical rule that decides which one you are writing:

> A test file is colocated **if and only if** it imports exactly one module from the package's
> `src/` and does not boot an `Application`. Otherwise it goes in `tests/`.

```text
packages/core/
├── src/
│   ├── di/
│   │   ├── container.ts
│   │   ├── container.test.ts          ← unit, colocated
│   │   ├── scope.ts
│   │   ├── scope.test.ts              ← unit, colocated
│   │   └── token.ts
│   ├── graph/
│   │   ├── graph-builder.ts
│   │   ├── graph-builder.test.ts
│   │   ├── graph-validator.ts
│   │   └── graph-validator.test.ts
│   └── testing/
│       ├── create-test-app.ts
│       └── override.ts
└── tests/
    ├── fixtures/
    │   ├── decorator-app/              ← the dual-API parity fixture pair
    │   └── define-app/
    ├── lifecycle-order.test.ts         ← integration, boots an app
    ├── module-visibility.test.ts
    ├── graph-equivalence.test.ts
    └── types/
        └── api-surface.test-d.ts
```

Why colocated for units, and why we did not choose a single `tests/` mirror tree:

1. **Deletion pressure.** When `container.ts` is deleted, `container.test.ts` is right there and
   goes with it. Mirror trees accumulate orphan tests for code that no longer exists; we have
   watched that happen in every large monorepo any of us has worked in.
2. **Rename safety.** `git mv src/di/container.ts src/di/registry.ts` moves the test in the same
   commit, and the filename rule (`kebab-case`, one primary export) keeps the pairing obvious.
3. **Review locality.** A reviewer reading a diff sees the behaviour change and the assertion
   change in adjacent hunks. Coverage of a PR becomes visually obvious rather than a report.
4. **Import honesty.** A colocated unit test can only import `./container` without looking absurd,
   which is exactly the constraint that keeps unit tests unit-sized.

And why integration tests are *not* colocated: they have no single subject file to sit next to.
`lifecycle-order.test.ts` exercises `application.ts`, `module-registry.ts`, `container.ts` and
`graph-builder.ts` at once. Putting it in `src/` next to an arbitrary one of those four is a lie
about ownership, and it would drag test-only fixture modules into the published `src/` tree.

Naming rules:

| Kind | Filename | Example |
| --- | --- | --- |
| Unit | `<subject>.test.ts` | `packages/core/src/di/container.test.ts` |
| Integration | `<behaviour>.test.ts` | `packages/core/tests/lifecycle-order.test.ts` |
| Type-level | `<surface>.test-d.ts` | `packages/data/tests/types/dto-types.test-d.ts` |
| Conformance run | `conformance.test.ts` | `adapters/fastify/tests/conformance.test.ts` |
| Bench-as-test | `<metric>.bench.test.ts` | `benchmarks/bootstrap/cold-start.bench.test.ts` |
| Regression | `regression/<issue-id>.test.ts` | `packages/http/tests/regression/gh-412.test.ts` |

`describe` blocks name the exported symbol (`describe("container.resolve")`). Test names are a
sentence stating the guarantee, present tense, no "should": `test("rejects a Singleton that
depends on a Request-scoped provider")`.

Fixtures live in `tests/fixtures/` and are never imported from `src/`. A fixture that needs to be
shared across packages moves to `packages/core/src/testing/` and becomes public API — with a
changeset.

---

## 4. Coverage bars and how they are enforced

From [CANON §16](../CANON.md#16-quality-bars-non-negotiable):

| Package | Lines | Functions | Statements | Branches |
| --- | --- | --- | --- | --- |
| `@latticejs/core` | **90%** | 90% | 90% | 85% |
| `@latticejs/data` | **90%** | 90% | 90% | 85% |
| `@latticejs/http` | 80% | 80% | 80% | 75% |
| `@latticejs/events` | 80% | 80% | 80% | 75% |
| `@latticejs/devtools` | 80% | 80% | 80% | 75% |
| `@latticejs/cli` | 80% | 80% | 80% | 75% |
| `adapters/*` | 80% | 80% | 80% | 75% |

Enforcement, in order of when it bites:

1. **Locally** — `pnpm test:coverage` runs the identical thresholds. There is no "CI is stricter"
   surprise.
2. **CI `test` job** — the Node 20.11 / 22 / 24 matrix; the 20.11 leg runs `--coverage` and fails
   the build on any threshold miss. Node 20.11 is the floor from
   [CANON §15](../CANON.md#15-toolchain--fixed); a failure there is a real failure, never a reason
   to raise `engines`.
3. **PR comment** — the coverage bot posts a per-package delta. A drop of more than 0.5% on a
   package that is already above its bar is a review conversation, not an automatic block.
4. **Ratchet** — thresholds are raised, never lowered. Lowering a threshold requires a PR that
   explains why in the description and is approved by two maintainers. There is no `/* istanbul
   ignore */`-style escape hatch; use `v8` ignore hints only for genuinely unreachable defensive
   branches, and comment why on the line above.

Coverage is a floor, not a goal. 90% lines on `core` with no test for scope widening is a failing
package that happens to have a green badge. The obligations table in §11 is the real bar.

---

## 5. The testing kit

Shipped as **subpath exports of the existing packages** — `@latticejs/core/testing`,
`@latticejs/http/testing`, `@latticejs/data/testing`, `@latticejs/events/testing`. There is no
seventh package ([CANON §2](../CANON.md#2-package-boundary--exactly-six-public-packages)). The kit
is built in phase 2 as work package `P2-09`; see [phase 2 plan](../plan/04-phase-2.md).

### 5.1 `createTestApp()`

```ts
function createTestApp(root: ModuleRef, opts?: TestAppOptions): Promise<TestApplication>

type TestAppOptions = {
  overrides?: Override[]
  config?: Record<string, string>
  listen?: boolean          // default false — no socket is bound
}

type TestApplication = Application & {
  readonly graph: ApplicationGraph
  resolve<T>(token: Token<T>): Promise<T>
  withRequestContext<T>(fn: (ctx: Context) => Promise<T>, seed?: Partial<Context>): Promise<T>
  close(): Promise<void>
}
```

Four properties make this a kit rather than a helper, and each one is itself tested:

- Overrides are applied **to the graph before validation**. An override that widens a scope fails
  the test exactly the way it would fail production.
- `listen: false` is the default. Requests go through the router directly, which is why boot is
  **< 40 ms** — asserted, not aspirational.
- `override()` against a token that no provider supplies throws `LATTICE_OVERRIDE_UNKNOWN_TOKEN`
  and lists near-miss token names. A typo'd override that silently does nothing is the classic
  invisible test bug and we refuse to have it.
- Two `createTestApp` calls in one process share no singleton state.

### 5.2 A representative integration test

```ts
// packages/http/tests/user-routes.test.ts
import { beforeEach, afterEach, expect, test, vi } from "vitest"
import { createTestApp, override, type TestApplication } from "@latticejs/core/testing"
import { httpTestClient } from "@latticejs/http/testing"
import { inMemoryRepository, fixedClock } from "@latticejs/data/testing"
import { AppModule } from "./fixtures/decorator-app/app-module.js"
import { UserRepository, MAILER, CLOCK } from "./fixtures/decorator-app/tokens.js"

let app: TestApplication
const send = vi.fn(async () => undefined)

beforeEach(async () => {
  send.mockClear()
  app = await createTestApp(AppModule, {
    overrides: [
      override(UserRepository).useValue(inMemoryRepository<User>()),
      override(MAILER).useValue({ send }),
      override(CLOCK).useValue(fixedClock("2026-08-22T00:00:00.000Z")),
    ],
    config: { DATABASE_URL: "postgres://localhost/test", DB_POOL_SIZE: "1" },
  })
})

afterEach(async () => {
  await app.close()
})

test("creates a user and returns the serialised contract", async () => {
  const client = httpTestClient(app)

  const res = await client.post("/users").json({ name: "Avijit", email: "a@example.com" })

  expect(res.status).toBe(201)
  expect(res.body).toEqual({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: "Avijit",
    email: "a@example.com",
    createdAt: "2026-08-22T00:00:00.000Z",
  })
  expect(send).toHaveBeenCalledTimes(1)
})

test("rejects an invalid contract with the canonical error envelope", async () => {
  const client = httpTestClient(app)

  const res = await client.post("/users").json({ name: "A", email: "nope" })

  expect(res.status).toBe(422)
  expect(res.body.error.code).toBe("VALIDATION_FAILED")
  expect(res.body.error.requestId).toMatch(/^req_/)
  expect(res.body.error.details).toEqual([
    { path: "name", code: "TOO_SHORT", message: "Expected at least 2 characters" },
    { path: "email", code: "INVALID_EMAIL", message: "Expected a valid email address" },
  ])
})
```

### 5.3 Provider mocking with typed tokens

Tokens carry their type, so a mock that does not satisfy the interface is a **compile** error, not
a runtime surprise. This is why symbol tokens created through `token<T>()` are preferred over bare
strings for anything you will mock.

```ts
// packages/core/tests/fixtures/decorator-app/tokens.ts
import { token } from "@latticejs/core"

export type Mailer = { send(to: string, subject: string, body: string): Promise<void> }
export type Clock = { now(): Date }

export const MAILER = token<Mailer>("Mailer")
export const CLOCK = token<Clock>("Clock")
```

```ts
const mailer: Mailer = { send: vi.fn(async () => undefined) }

override(MAILER).useValue(mailer)               // ✓ typechecks
override(MAILER).useValue({ send: vi.fn() })    // ❌ Promise<void> vs undefined — compile error
override(MAILER).useClass(ConsoleMailer)        // ✓ if ConsoleMailer implements Mailer
override(MAILER).useFactory(() => mailer)       // ✓
```

Consuming those tokens uses the positional `deps` array — there are no parameter decorators in the
TC39 proposal, so [CANON §4](../CANON.md#4-authoring-model--dual-api-neither-is-second-class)'s
three declaration forms are the only ones that exist:

```ts
@Injectable({ deps: [UserRepository, MAILER, CLOCK] })
class UserService {
  constructor(
    private readonly repo: UserRepository,
    private readonly mailer: Mailer,
    private readonly clock: Clock,
  ) {}
}
```

### 5.4 Request helper

`httpTestClient(app)` speaks to the router directly. No port, no `fetch`, no `supertest`, no
adapter — which means the same test file runs unchanged against every adapter in the conformance
suite.

```ts
const client = httpTestClient(app)

await client.get("/users/42")
await client.get("/users").query({ page: "2", limit: "50" })
await client.post("/users").json(body)
await client.post("/users").json(body).header("authorization", "Bearer t")
await client.delete("/users/42").expect(204)          // throws with the body on mismatch

// Response shape
type TestResponse = {
  status: number
  headers: Record<string, string>
  body: unknown                 // parsed when content-type is JSON
  text: string
}
```

`withRequestContext` is the escape hatch for testing Request-scoped providers without a route:

```ts
test("the transaction provider is one instance per request", async () => {
  const [a, b] = await Promise.all([
    app.withRequestContext((ctx) => ctx.container.resolve(TRANSACTION)),
    app.withRequestContext((ctx) => ctx.container.resolve(TRANSACTION)),
  ])
  expect(a).not.toBe(b)
})
```

### 5.5 In-memory adapters

Every adapter interface ships an in-memory implementation in the owning package's `testing`
subpath. They are not toys: they honour the same contract and pass the same conformance suite as
the real thing (§7).

| Helper | Package | Behaviour |
| --- | --- | --- |
| `inMemoryRepository<T>()` | `@latticejs/data/testing` | Full `Repository<T>` over a `Map`, honouring `tx` isolation and rollback |
| `fakeCache()` | `@latticejs/data/testing` | `Cache` with a controllable clock, `hits`/`misses` counters, forced stampede |
| `rollbackTransaction(db)` | `@latticejs/data/testing` | Wraps a test in a transaction that always rolls back — real database, zero cleanup |
| `inMemoryBus()` | `@latticejs/events/testing` | The built-in bus with deterministic ordering and no timers |
| `memoryHttpAdapter()` | `@latticejs/http/testing` | The adapter `httpTestClient` drives when `listen: false` |

```ts
test("a rolled-back transaction leaves no rows", async () => {
  const db = await app.resolve(DATABASE)
  await rollbackTransaction(db, async (tx) => {
    await users.create({ name: "Avijit", email: "a@example.com" }, { transaction: tx })
    expect(await users.count({ transaction: tx })).toBe(1)
  })
  expect(await users.count()).toBe(0)
})
```

### 5.6 Fake clock

Time is injected, never read from the ambient environment. `Date.now()` inside framework code is a
review rejection; the `CLOCK` token exists for exactly this reason.

```ts
import { fixedClock, controllableClock } from "@latticejs/data/testing"

const clock = controllableClock("2026-08-22T00:00:00.000Z")

override(CLOCK).useValue(clock)

test("retries with exponential backoff", async () => {
  const attempts: number[] = []
  bus.subscribe(UserCreated, async () => { attempts.push(clock.now().getTime()); throw new Error("boom") })

  await bus.publish(UserCreated({ userId: "u1", email: "a@example.com" }))

  await clock.advance("1s");  await events.drain()
  await clock.advance("2s");  await events.drain()
  await clock.advance("4s");  await events.drain()

  expect(attempts).toHaveLength(4)
  expect(await events.deadLettered(UserCreated)).toHaveLength(1)
})
```

`clock.advance()` also drives `vi.advanceTimersByTimeAsync` so framework timers move with it. A
test that calls `setTimeout` to "wait for the retry" is rejected in review — see §9.

### 5.7 Event assertion helpers

```ts
import { eventRecorder } from "@latticejs/events/testing"

const events = eventRecorder(app)

await client.post("/users").json({ name: "Avijit", email: "a@example.com" })
await events.drain()                       // resolves only after retries and DLQ writes settle

expect(events.published(UserCreated)).toHaveLength(1)
expect(events.published(UserCreated)[0].payload.email).toBe("a@example.com")
expect(events.handled(UserCreated, SendWelcomeEmail)).toBe(1)
expect(events.deadLettered(UserCreated)).toHaveLength(0)
expect(events.order()).toEqual(["UserCreated", "WelcomeEmailSent"])
```

`drain()` is the whole point. Never `await new Promise(r => setTimeout(r, 50))` — that is the
single most common source of flake in event-driven test suites, and it is banned here.

---

## 6. The dual-API parity test

[CANON §4](../CANON.md#4-authoring-model--dual-api-neither-is-second-class) says both authoring
styles must produce identical graph nodes, and
[CANON §17](../CANON.md#17-phasing) says the decorator-free MVP program must produce a
**byte-identical** `graph.json`. That is a test, and it ships with every feature.

### 6.1 The fixture pair

Each parity case is two module trees that must be behaviourally identical:

```text
packages/core/tests/fixtures/
├── decorator-app/
│   ├── app-module.ts        @Module({ imports: [UserModule] })
│   ├── user-module.ts       @Module({ controllers: [...], providers: [...] })
│   ├── user-controller.ts   @Controller("/users") + @Get
│   ├── user-service.ts      @Injectable({ deps: [UserRepository] })
│   └── tokens.ts            shared between both trees
└── define-app/
    ├── app-module.ts        defineModule({ name: "app", imports: [UserModule] })
    ├── user-module.ts       defineModule({ name: "users", ... })
    ├── user-controller.ts   defineController({ path: "/users", routes: [...] })
    └── user-service.ts      defineService({ name: "UserService", inject: [...], factory })
```

Both trees import `tokens.ts` so token identity is shared. Both declare the same module `name`,
because node ids derive from it — `module:users`, `provider:users/UserService`. A parity test that
fails on ids is usually telling you the two fixtures disagree about a name, which is itself worth
knowing.

### 6.2 The assertion

```ts
// packages/core/tests/graph-equivalence.test.ts
import { expect, test } from "vitest"
import { createTestApp, expectGraphsEqual } from "@latticejs/core/testing"
import type { ModuleRef, ApplicationGraph } from "@latticejs/core"
import { AppModule as DecoratorApp } from "./fixtures/decorator-app/app-module.js"
import { AppModule as DefineApp } from "./fixtures/define-app/app-module.js"

async function buildGraph(root: ModuleRef): Promise<ApplicationGraph> {
  const app = await createTestApp(root, { listen: false })
  try {
    return app.graph
  } finally {
    await app.close()
  }
}

test("decorator and define* forms produce byte-identical graph JSON", async () => {
  const [a, b] = await Promise.all([buildGraph(DecoratorApp), buildGraph(DefineApp)])

  // Readable structural diff first — this is what a failure should show you.
  expectGraphsEqual(a, b)

  // Then the hard guarantee CANON §17 actually promises.
  expect(JSON.stringify(a, null, 2)).toBe(JSON.stringify(b, null, 2))
})
```

Byte-identity requires the graph builder to emit deterministic key order and deterministic array
order. That is a real constraint on the builder, and it is the point: it is what makes
`dist/graph.json` diffable across builds and what lets devtools cache on a content hash.

### 6.3 The obligation

**Every feature PR that adds a capability adds a parity case.** A new decorator with no `defineX()`
counterpart, or a `defineX()` option with no decorator counterpart, is an incomplete feature and is
sent back. The parity suite is the mechanical enforcement of the dual-API promise; without it the
`define*()` API rots within two releases.

Add the case by extending both fixture trees and adding one `test()` to
`graph-equivalence.test.ts`. If the capability is HTTP- or events-specific, the fixture pair lives
in that package's `tests/fixtures/` and the test in `packages/<pkg>/tests/graph-equivalence.test.ts`.

---

## 7. Adapter conformance suites

An adapter is a promise to behave exactly like the interface it implements. We do not take that on
trust, and we do not let each adapter author invent their own tests. Each adapter interface owns
one exported suite; every implementation runs it.

```ts
// adapters/fastify/tests/conformance.test.ts
import { describeHttpAdapterConformance } from "@latticejs/http/testing"
import { fastifyAdapter } from "../src/index.js"

describeHttpAdapterConformance({
  name: "fastify",
  create: () => fastifyAdapter(),
})
```

```ts
// adapters/postgres/tests/conformance.test.ts
import { describeDatabaseAdapterConformance } from "@latticejs/data/testing"
import { postgresAdapter } from "../src/index.js"

describeDatabaseAdapterConformance({
  name: "postgres",
  create: () => postgresAdapter({ url: process.env.TEST_DATABASE_URL ?? "postgres://localhost/lattice_test" }),
  supports: { savepoints: true, listenNotify: true },
})
```

| Suite | Exported from | Cases | What it pins down |
| --- | --- | --- | --- |
| `describeHttpAdapterConformance` | `@latticejs/http/testing` | 62 | Method and path matching, params and query decoding, headers casing, body parsing limits, streaming responses, 404 vs 405, `AppError` → wire format, graceful shutdown draining in-flight requests, keep-alive behaviour |
| `describeDatabaseAdapterConformance` | `@latticejs/data/testing` | 48 | CRUD, transaction commit and rollback, nested transactions or documented refusal, isolation level honoured, connection release on throw, error mapping to `AppError` codes |
| `describeCacheAdapterConformance` | `@latticejs/data/testing` | 27 | get/set/delete, TTL expiry against the injected clock, `getOrSet` stampede protection, namespace isolation, serialization round-trip for every DTO primitive |
| `describeEventAdapterConformance` | `@latticejs/events/testing` | 43 | At-least-once delivery, ordering guarantees the adapter claims, idempotency key handling, retry with backoff, DLQ after max attempts, outbox relay publish-once-per-row |

Rules:

1. **A new adapter is not merged until its conformance run is green.** No `.skip`, no "known
   failures" file.
2. **Capability flags, not skipped tests.** If a backend genuinely cannot do something (Redis has
   no savepoints), declare it in `supports` and the suite asserts the *documented refusal* —
   calling `savepoint()` must throw `LATTICE_UNSUPPORTED_CAPABILITY` with a message naming the
   adapter. Silently doing nothing is a conformance failure.
3. **A bug found in one adapter becomes a case in the shared suite**, not a test in that adapter's
   own folder. This is how the suites grow to be worth something.
4. **Adapters needing a real backend** get a `docker-compose.test.yml` in their folder and run in
   CI under a services block. `pnpm test --project conformance` skips those files locally when the
   backend is unreachable and prints why; CI sets `LATTICE_REQUIRE_BACKENDS=1`, which turns the
   skip into a failure.
5. The in-memory implementations from §5.5 run the same suites. If `fakeCache()` does not pass
   `describeCacheAdapterConformance`, it is lying to every test that uses it.

---

## 8. Snapshot policy

Snapshots are allowed for **generated artifacts whose exact shape is a public promise**, and
nowhere else.

**May be snapshotted:**

| Artifact | File | Why |
| --- | --- | --- |
| `graph.json` for a fixture app | `tests/__snapshots__/graph.snap` | The graph *is* the contract; a diff here is exactly the signal we want in review |
| `lattice doctor` / `graph` / `routes` / `modules` stdout | `packages/cli/tests/__snapshots__/*.snap` | CLI output is a product surface ([CANON §13](../CANON.md#13-cli-surface)) and its formatting is a promise |
| Generated OpenAPI document | `packages/http/tests/__snapshots__/openapi.snap` | A wire contract consumed by client generators |
| `dto.jsonSchema()` output | `packages/data/tests/__snapshots__/json-schema.snap` | Same reason |
| Bootstrap error messages for the top ~20 failure modes | `packages/core/tests/__snapshots__/errors.snap` | [CANON §9](../CANON.md#9-errors): a vague error is a bug; the snapshot is how we keep them good |

**May not be snapshotted:**

- Anything containing a timestamp, duration, port, pid, absolute path, hostname or random id.
  Normalise them through `scrub()` from `@latticejs/core/testing` before snapshotting, or assert on
  fields individually.
- HTTP response bodies from application logic. Write the object literal — a reviewer must be able
  to see the expected payload without opening a second file.
- Internal data structures: container maps, radix tree shape, metadata registries. These are
  implementation details, and a snapshot converts every refactor into a merge conflict.
- Stack traces.
- Anything larger than **200 lines**. Split the case or assert on the specific fields.

Discipline:

```bash
pnpm test -u          # regenerate — never run this to "make CI pass"
```

Every snapshot update in a PR is called out in the description with one sentence explaining why the
output changed. `--ci` is set in CI, so a missing snapshot fails rather than being written. Obsolete
snapshots fail the run; run `pnpm test -u` to prune them in a dedicated commit.

---

## 9. Flake policy

A flaky test is treated as a **failing** test. There is no third state.

**Prevention — these are review rejections:**

| Banned | Use instead |
| --- | --- |
| `setTimeout` / `sleep` to "wait for" async work | `events.drain()`, `await app.close()`, an awaited promise, or `clock.advance()` |
| `Date.now()` or `new Date()` in framework code or assertions | the injected `CLOCK` token, `fixedClock`, `controllableClock` |
| A hard-coded port | `listen: false`, or `listen(0)` and read the assigned port |
| Real network calls in unit or integration tests | in-memory adapters (§5.5) |
| `retry` in a Vitest config or `test.retry()` | fix the test |
| Order-dependent tests sharing module-level mutable state | build state in `beforeEach`; two `createTestApp` calls share nothing |
| Asserting on `Object.keys()` order of a non-deterministic map | sort, or assert with `toEqual` on a set |
| `expect(x).toBeTruthy()` on a value with a knowable shape | assert the shape |

**Detection.** A nightly workflow runs the full suite **5×** on `main` with `--sequence.shuffle`
and a different `--sequence.seed` each pass. Any test that is not consistently green is flaky by
definition, regardless of how it behaves locally.

**Response, with deadlines:**

1. **Within 24 hours of detection** the test is quarantined: `test.skip` with a comment
   `// QUARANTINED gh-<id>: <one-line symptom>` and an issue labelled `flake` assigned to the
   package owner. A quarantined test does not block the queue; a flaky one does.
2. **Within 10 working days** it is fixed or deleted. Deletion is an acceptable outcome and requires
   naming what coverage was lost and what replaces it.
3. **More than 5 quarantined tests in one package** freezes feature merges to that package until
   the count is back under 5. This is the only mechanism we have found that stops quarantine from
   becoming a graveyard.
4. **Reverting is the default fix for a flake introduced by a merged PR.** Roll back first, debug
   after.

**Bench flake** is handled differently because shared runners give ±8% noise: the perf gate
compares medians of five runs and requires **two consecutive failing runs** before it blocks. See
[repo structure §7](../plan/07-repo-structure.md#7-ci-pipeline).

---

## 10. Benchmarks as tests

The budgets in [CANON §16](../CANON.md#16-quality-bars-non-negotiable) are assertions, not
aspirations. Each one has a test file that fails the build.

```ts
// benchmarks/bootstrap/cold-start.bench.test.ts
import { expect, test } from "vitest"
import { measureColdStart } from "../harness/measure.js"

test("examples/rest-api cold start stays under 100 ms", async () => {
  const { medianMs, runs } = await measureColdStart("examples/rest-api", { runs: 20 })
  expect(runs).toBe(20)
  expect(medianMs).toBeLessThan(100)
})
```

| Budget | Measured as | Threshold | File |
| --- | --- | --- | --- |
| Cold start | process start → `listen` callback, median of 20 runs, Node 24 | **< 100 ms** | `benchmarks/bootstrap/cold-start.bench.test.ts` |
| HTTP overhead | autocannon 30 s / 100 connections vs bare Node `http` baseline | **< 15%** | `benchmarks/http/overhead.bench.test.ts` |
| Validation throughput | mitata, 5-field `CreateUserDTO` fixture, Node 24 | **≥ 1.0 M ops/s** | `benchmarks/dto/parse.bench.test.ts` |
| Graph build | 200 modules / 1 000 providers fixture, median of 10 | **< 250 ms** | `benchmarks/bootstrap/graph-build.bench.test.ts` |
| Test-app boot | `createTestApp` on `examples/rest-api` | **< 40 ms** | `packages/core/tests/testing-kit/boot-time.test.ts` |

Regression detection compares against `benchmarks/baselines/main.json`; anything more than 5% worse
than baseline fails the `bench` job. Merges to `main` rewrite the baseline through an automated
commit. A PR that legitimately trades performance for correctness says so in the description and a
maintainer approves the baseline move in the same PR.

---

## 11. What each kind of contribution must test

This table is the review checklist. A PR that does not satisfy its row is not merged.

| Contribution | Unit | Integration | Parity (dual API) | Conformance | Snapshot | Bench | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **New DI feature** (scope, provider form, resolution rule) | Required — full matrix incl. the negative cases | Required — through a booted app | **Required** | — | Graph snapshot if node shape changes | Graph-build bench if it touches resolution | [core spec](../packages/core.md) |
| **Graph node or edge change** | Required — serialization + id stability | Required | **Required** | — | **Required** — `graph.snap` | Required | [architecture](../plan/01-architecture.md) + core spec |
| **New route/HTTP feature** | Router + pipeline units | Required — `httpTestClient` | **Required** | Re-run HTTP suite | OpenAPI snapshot if the document changes | Required if in the request path | [http spec](../packages/http.md) |
| **New DTO combinator** | Required — accept set, reject set, `Infer` via `.test-d.ts` | One route using it end to end | **Required** if it has a decorator form | — | `json-schema.snap` | `parse.bench` if it touches the hot path | [data spec](../packages/data.md) |
| **New event capability** | Bus units with `controllableClock` | Required — `eventRecorder` + `drain()` | **Required** | Re-run event suite | — | — | [events spec](../packages/events.md) |
| **New adapter** | Adapter-specific units only | — | — | **Required — full suite green, no skips** | — | HTTP adapters: overhead bench | Adapter README + [http](../packages/http.md)/[data](../packages/data.md) spec |
| **New doctor rule** | Rule unit over a synthetic graph | Rule over a real booted app | — | — | **Required** — CLI output snapshot | — | [devtools spec](../packages/devtools.md) |
| **New CLI command or flag** | Arg parsing + renderer units | Command against a scaffolded temp project | — | — | **Required** — stdout snapshot | — | [cli spec](../packages/cli.md) |
| **New error code** | Message content + `code`/`status` | Thrown through a real failure path | — | — | **Required** — `errors.snap` | — | Error reference; code registered in `packages/core/src/errors/codes.ts` |
| **Bug fix** | **Regression test in `tests/regression/gh-<id>.test.ts` that fails before the fix** | If the bug needed a booted app to reproduce | — | If the bug was in adapter behaviour → add the case to the shared suite | — | — | Changelog line via changeset |
| **Performance work** | — | Behaviour must be unchanged; existing tests must pass untouched | — | — | — | **Required** — before/after in the PR description | — |
| **Refactor, no behaviour change** | Existing tests pass **without modification** | Same | — | — | Snapshots unchanged | Bench unchanged within 5% | — |
| **Docs only** | — | Code samples in changed docs compile under `pnpm docs:typecheck` | — | — | — | — | n/a |

Two standing rules from [CANON §16](../CANON.md#16-quality-bars-non-negotiable) that this table
does not repeat per row:

- **Every bug fix ships with a regression test.** A fix with no failing-before test is not a fix,
  it is a hope.
- **Public API changes require a changeset and a doc update in the same PR.** See
  [RELEASE](./RELEASE.md) and [CONTRIBUTING](./CONTRIBUTING.md).

---

## 12. Checklist before you open the PR

- [ ] New tests are in the right layer per §1, in the right location per §3, named per §3
- [ ] `pnpm test` green locally, including `--project conformance` if you touched an adapter
- [ ] `pnpm test:coverage` green — no threshold drop
- [ ] Parity case added if the change adds a capability (§6)
- [ ] No `setTimeout`, no `Date.now()`, no hard-coded port, no `retry` (§9)
- [ ] Snapshot updates explained in one sentence each in the PR description (§8)
- [ ] Bench run and numbers pasted if the change touches bootstrap, resolution, routing or parsing (§10)
- [ ] The obligations for your contribution's row in §11 are all satisfied
