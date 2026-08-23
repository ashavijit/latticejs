# Contributing to LatticeJS

The contributor front door: how to set the repo up, find work, name your branch, get reviewed, and land a change.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. Before anything else

Read [`docs/CANON.md`](../CANON.md). It is the single source of truth for the package boundary, the
DI model, the decorator strategy, the toolchain, the phases and the quality bars. **A PR that
contradicts CANON is closed, however good the code is** — the correct move is an
[ADR](../adr/README.md) first (§9).

Three things are settled and are the most common source of a rejected first PR:

1. **Six public packages.** `core`, `http`, `data`, `events`, `devtools`, `cli`, plus the
   `latticejs` meta-package. Anything else is an adapter under `adapters/`. A seventh package needs
   an ADR.
2. **Standard TC39 decorators only.** No `reflect-metadata`, no `experimentalDecorators`, no
   `emitDecoratorMetadata`, and **no parameter decorators** — they do not exist in the proposal.
   Constructor dependencies are declared via `@Injectable({ deps: [...] })`, `static deps = [...]`,
   or the `inject:` array of `defineService()`.
3. **The graph is the IR.** If your feature cannot be represented as graph nodes and edges, it is
   not a framework feature yet.

---

## 1. Prerequisites

| Tool | Version | Check |
| --- | --- | --- |
| Node.js | **>= 20.11** (develop on 24.x) | `node -v` |
| pnpm | **10.11+** | `corepack enable && pnpm -v` |
| Git | 2.40+ | `git --version` |
| Docker | any recent — only for adapter conformance against real backends | `docker compose version` |

Do not use npm or yarn in this repo. The workspace uses pnpm's isolated linker, which is
[enforcement layer 1](../plan/07-repo-structure.md#2-pnpm-workspaceyaml) for the dependency rules in
[CANON §2](../CANON.md#2-package-boundary--exactly-six-public-packages): a package can only import
what it declares. A hoisting package manager silently defeats that.

---

## 2. Local setup — five commands

```bash
git clone https://github.com/latticejs/lattice.git && cd lattice
corepack enable
pnpm install
pnpm build
pnpm test
```

`pnpm build` before `pnpm test` is not optional: the `test` task in `turbo.json` depends on
`^build`, because packages consume each other through their built `dist/` and `exports` maps
exactly as users do. Testing against `src/` would let a broken exports map pass CI — which is the
failure mode that breaks every downstream consumer.

Expected: ~90 s cold on a laptop, under 15 s warm from the Turborepo cache. If `pnpm test` is not
green on a fresh clone, that is a bug — open an issue before doing anything else.

Then, to see the framework actually run:

```bash
pnpm --filter @latticejs/example-rest-api dev
curl http://localhost:3000/users
pnpm --filter @latticejs/example-rest-api exec lattice graph --format=mermaid
```

---

## 3. Repo tour

| Path | What lives there | Touch it when |
| --- | --- | --- |
| `docs/CANON.md` | Locked decisions. Single source of truth. | Never, except through an accepted ADR |
| `docs/plan/` | Overview, architecture, roadmap, per-phase work packages, repo structure | Ticking a work package, or changing the plan |
| `docs/adr/` | Architecture Decision Records + the template in `README.md` | Proposing or recording a decision |
| `docs/guides/` | This file, [CODEGUIDE](./CODEGUIDE.md), [TESTING](./TESTING.md), [RELEASE](./RELEASE.md), getting-started | Any user-facing behaviour change |
| `docs/packages/` | Per-package API specs: [core](../packages/core.md), [http](../packages/http.md), [data](../packages/data.md), [events](../packages/events.md), [devtools](../packages/devtools.md), [cli](../packages/cli.md) | Any public API change |
| `packages/core/` | `Application`, module registry, DI container, scopes, lifecycle, `ctx`, graph builder/validator, config, errors. **Zero runtime dependencies.** | DI, modules, lifecycle, graph |
| `packages/http/` | Radix router, pipeline, controllers, guards, interceptors, HTTP adapters, OpenAPI | Routes, request handling |
| `packages/data/` | `dto/`, `database/`, `cache/`, `config/` — one package, four subpath exports | Contracts, persistence, cache |
| `packages/events/` | EventBus, handlers, retry, DLQ, outbox, scheduler, queue | Anything asynchronous |
| `packages/devtools/` | Graph analysis, doctor rules, explorers, health, OTel wiring. **Imports `core` only.** | Doctor rules, graph tooling |
| `packages/cli/` | The `lattice` binary and its commands, generators, codemods | CLI surface |
| `packages/latticejs/` | Meta-package: re-exports the six | Almost never — it is generated shape |
| `packages/*/src/internal/` | Internal-only code, in no `exports` map, no stability promise | Freely |
| `packages/*/src/testing/` | The testing kit, published as the `/testing` subpath | Test helpers that users need |
| `adapters/` | `fastify`, `express`, `postgres`, `mongodb`, `redis`, `kafka`, `nats` — independently versioned | Backend integrations |
| `examples/` | `rest-api`, `microservice`, `saas`, `event-driven` — also the e2e suite | Proving a feature works end to end |
| `benchmarks/` | autocannon + mitata harnesses, `baselines/main.json`, `RESULTS.md` | Hot-path changes |
| `.changeset/` | Pending release notes | Every user-visible change |
| `.claude/skills/` | Claude Code skills for this repo (§11) | Working with Claude Code |
| `scripts/` | `check-exports.ts`, `check-boundaries.ts`, `bench-compare.ts`, `untag.ts` | Tooling changes |

---

## 4. Everyday commands

| Command | What it does | When |
| --- | --- | --- |
| `pnpm install` | Install with a frozen lockfile check | After pulling |
| `pnpm dev` | `turbo watch` across every package — rebuilds on save | While working |
| `pnpm --filter @latticejs/core dev` | Watch one package | Focused work |
| `pnpm test` | Full Vitest run, every project | Before pushing |
| `pnpm test --project unit` | Unit layer only, ~15 s | Tight loop |
| `pnpm test:watch` | Vitest watch on unit + integration | While working |
| `pnpm test:coverage` | Coverage with the CI thresholds applied | Before pushing |
| `pnpm vitest run -t "scope widening"` | One test by name | Debugging |
| `pnpm build` | tsup JS + `tsc --emitDeclarationOnly` types, all packages | Before `pnpm test` on a fresh tree |
| `pnpm typecheck` | `tsc --build` across the solution | Before pushing |
| `pnpm lint` | ESLint 9 flat config, incl. the import-boundary rule | Before pushing |
| `pnpm format` | Prettier write | Before pushing |
| `pnpm boundary` | Dependency-direction check: `core` imports nothing internal, `devtools` sees only `core`, adapter peer ranges valid | After moving code between packages |
| `pnpm exports` | Resolves every subpath in every `exports` map, ESM and CJS | After touching a `package.json` |
| `pnpm graph` | Builds `examples/rest-api` and prints its Application Graph | Understanding the IR |
| `pnpm bench` | Runs `benchmarks/` and compares to `baselines/main.json` | Hot-path changes |
| `pnpm changeset` | Add a release note | Every user-visible change |
| `pnpm changeset status --verbose` | What the next release would be | Curiosity, release prep |

The pre-push set, in the order CI runs it:

```bash
pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm boundary
```

---

## 5. Picking up work

### 5.1 Where work comes from

All planned work lives in the phase plans, not in a backlog tool:

| Phase | Plan | Version | Status |
| --- | --- | --- | --- |
| 1 — Foundation | [`docs/plan/03-phase-1-mvp.md`](../plan/03-phase-1-mvp.md) | `0.1.0-alpha` | **In progress** |
| 2 — Platform | [`docs/plan/04-phase-2.md`](../plan/04-phase-2.md) | `0.5.0-beta` | Planned |
| 3 — Distributed | [`docs/plan/05-phase-3.md`](../plan/05-phase-3.md) | `0.9.0-rc.1` | Planned |
| 4 — Graph tooling | [`docs/plan/06-phase-4.md`](../plan/06-phase-4.md) | `1.0.0` | Planned |

The [roadmap](../plan/02-roadmap.md) groups these into milestones `M1.1`–`M4.5` with hard exit
criteria. **Exit criteria are the acceptance tests.** If M1.1 says cycle detection must report the
full path and both module boundaries crossed, your PR is not done until a test asserts exactly that.

### 5.2 Work-package ids

Every unit of work has a stable id of the form `P<phase>-<NN>`:

```text
P1-04 · Radix router and route node emission
│  │    │
│  │    └── title — also the issue title and the PR title suffix
│  └─────── two-digit sequence within the phase, never renumbered
└────────── phase number
```

Each work package in the plan has the same six sections, and you should read all six before
starting: **Goal**, **Files** (the exact paths to create), **Public API**, **Tests**, **Depends on**,
**Size** (days and approximate LOC), followed by a `- [ ]` task list.

To pick one up:

1. Check **Depends on**. If a dependency is not ticked, that work is blocked — pick something else
   or do the dependency.
2. Comment on the tracking issue `[P1-04] Radix router and route node emission` to claim it. If no
   issue exists, open one with the work package pasted in.
3. Branch as `feat/http-p1-04-radix-router` (§6).
4. Tick the `- [ ]` boxes **in the plan file, in the same PR**, and only when that task's stated
   exit criteria actually pass. Do not tick a box because the code exists.
5. **Never silently rescope a work package.** If the scope is wrong, add a new work package or write
   an ADR — do not quietly change what `P1-04` means. Six months from now the roadmap has to still
   describe what shipped.

The `lattice-plan-progress` skill (§11) automates steps 1, 4 and 5.

---

## 6. Branch and commit conventions

### 6.1 Branches

```text
<type>/<scope>-<work-package>-<slug>

feat/http-p1-04-radix-router
fix/core-scope-widening-message
docs/testing-guide
chore/bump-vitest
```

Branches are short-lived — **under 5 days**. Rebase on `main`; never merge `main` into your branch.
Merges to `main` are squash-only, so the PR title becomes the commit on `main` and must itself be a
valid Conventional Commit.

### 6.2 Conventional Commits

```text
<type>(<scope>): <subject>

<body>

<footer>
```

**Types:**

| Type | Meaning |
| --- | --- |
| `feat` | New user-visible capability |
| `fix` | Bug fix |
| `perf` | Performance change, behaviour unchanged |
| `refactor` | Internal change, behaviour unchanged, no API change |
| `docs` | Documentation only |
| `test` | Tests only |
| `build` | Build config, tsup, tsconfig, packaging |
| `ci` | Workflows and CI scripts |
| `chore` | Dependency bumps, repo housekeeping |
| `revert` | Reverts a previous commit; body names the SHA |

**Scopes — this is the complete list, enforced by commitlint:**

```text
core   http   data   events   devtools   cli   adapters   docs
```

Eight scopes, no others. `core`, `http`, `data`, `events`, `devtools` and `cli` are the six package
names from [CANON §2](../CANON.md#2-package-boundary--exactly-six-public-packages); `adapters`
covers everything under `adapters/`; `docs` covers `docs/`, `README.md` and the docs site. Work that
spans packages uses the scope of the package that owns the behaviour, not a comma list. Repo-wide
housekeeping that fits none of them omits the scope entirely: `chore: bump pnpm to 10.12.0`.

**Breaking changes** use `!` and a `BREAKING CHANGE:` footer that states the migration:

```text
feat(core)!: freeze the application graph after bootstrap

The graph returned by Application.create() is now deeply frozen. Mutating it throws
LATTICE_GRAPH_FROZEN.

BREAKING CHANGE: code that pushed onto app.graph.providers must register a provider
through a module instead. See docs/guides/migration/2.0.md.
Closes #412
```

Examples that pass review:

```text
feat(http): match routes through the radix tree before any adapter is bound
fix(core): report the full cycle path and both module boundaries in LATTICE_CIRCULAR_DEPENDENCY
perf(data): compile DTO field validators once per schema instead of per parse
docs(docs): document the two-minor deprecation window
test(events): add the DLQ case to the shared event adapter conformance suite
```

Examples that do not:

```text
update stuff                       ← no type, no subject
feat(router): add radix tree       ← `router` is not a scope; use `http`
fix: bug                           ← says nothing
feat(core): Added the token helper ← past tense, capitalised; use imperative present
```

---

## 7. The PR checklist

Paste this into the PR description and tick it honestly. Unticked boxes with no explanation are the
fastest way to a slow review.

```md
### Work package
P1-04 · Radix router and route node emission — docs/plan/03-phase-1-mvp.md

### What changed


### Checklist
- [ ] CANON-compliant: no new public package, no parameter decorators, no reflect-metadata,
      no `any` in a public signature, `container.resolve()` not `get()`
- [ ] Both authoring styles supported and a parity case added to `graph-equivalence.test.ts`
- [ ] Tests at the right layer per docs/guides/TESTING.md §11; a bug fix has a regression test
      that fails before the fix
- [ ] `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm boundary` green locally
- [ ] Coverage bars met (90% lines core/data, 80% elsewhere) — no drop
- [ ] Changeset added (`pnpm changeset`), or `--empty` with a one-line justification
- [ ] Docs updated in the same PR: docs/packages/<pkg>.md and any affected guide
- [ ] `pnpm boundary` clean; any new runtime dependency justified below (core stays at zero)
- [ ] Benchmarks run and numbers pasted, if this touches bootstrap, resolution, routing or parsing
- [ ] Plan checkboxes ticked for tasks whose exit criteria now actually pass
- [ ] Snapshot updates explained, one sentence each

### New dependencies
(none / name + why + weight)

### Benchmarks
(n/a / before → after)
```

The five that block a merge outright, because CI enforces them:

1. **Changeset.** A change to a file reachable from a package `index.ts` with no `.changeset/*.md`
   fails the `changeset` gate. See [RELEASE §2](./RELEASE.md#2-the-changesets-workflow-step-by-step).
2. **Docs in the same PR.** [CANON §16](../CANON.md#16-quality-bars-non-negotiable): a public API
   change ships its documentation with it. Not "in a follow-up".
3. **Tests.** Per the obligations table in
   [TESTING §11](./TESTING.md#11-what-each-kind-of-contribution-must-test). No exceptions for bug
   fixes.
4. **Boundary check.** `pnpm boundary` fails on any illegal import, on a non-empty `dependencies`
   in `@latticejs/core`, or on an adapter peer range that does not cover the workspace version.
5. **Benchmark, if the change is on a hot path** — bootstrap, container resolution, routing, DTO
   parsing, serialization. Label the PR `perf` to run the bench job on the PR. Cold start must stay
   under 100 ms and HTTP overhead under 15%.

Keep PRs under **400 changed lines** excluding tests, snapshots and generated files. A 2 000-line
PR does not get a real review; it gets a rubber stamp, and we would rather it got neither.

---

## 8. Review expectations

### 8.1 Turnaround

| Kind | First response | Full review |
| --- | --- | --- |
| `main` is red — revert PR | **30 minutes** | immediately |
| Security fix | **4 business hours** | same day |
| Bug fix under 200 lines | 1 business day | 2 business days |
| Feature under 400 lines | 2 business days | 3 business days |
| Feature over 400 lines | 2 business days, likely asking for a split | negotiated |
| ADR | 3 business days | 7 business days for a decision |
| Docs only | 1 business day | 1 business day |

Ping the PR after the "first response" window has passed. That is not rude; it is the process. If a
review stalls for a week with no reason, escalate in the tracking issue and a maintainer will
reassign it.

### 8.2 What reviewers check, in order

1. **Does it agree with CANON?** Package boundary, decorator strategy, `defineX()` naming, DI rules,
   graph representability. This is checked first because it is the only thing that cannot be fixed
   by editing the diff.
2. **Is it representable in the graph, and is the parity case there?**
3. **Are the error messages good?** [CANON §9](../CANON.md#9-errors): a bootstrap error must name
   the file, the module and the fix. "Cannot resolve dependency" is a bug in our error message. This
   is the single most common change request on a first PR.
4. **Are the tests at the right layer, and would they fail without the change?**
5. **Public surface:** no `any`, `kebab-case.ts` filenames, one primary export per file, `index.ts`
   re-exports only, nothing internal leaking into an `exports` map.
6. **Then** style and taste, which Prettier and ESLint have mostly already settled.

### 8.3 Conventions in review comments

- `blocking:` must be resolved before merge.
- `suggestion:` take it or explain why not; either is fine.
- `nit:` cosmetic, never blocking, and the author may ignore it.
- `question:` the reviewer does not understand something; the fix is usually a comment in the code.

Reviewers give **at most one round of blocking feedback per concern**. If a reviewer approves with
`suggestion:` comments outstanding, the author merges. Two maintainer approvals are required only
for: a change to `.changeset/config.json`, a change to `release.yml`, lowering a coverage threshold,
or a `major` bump.

Authors: reply to every `blocking:` comment, resolve threads you have addressed, and push fixes as
new commits rather than force-pushing while a review is in flight — reviewers need to see the delta.
Squash happens at merge automatically.

---

## 9. Proposing a design change

Anything CANON decides — package count, decorator strategy, DI semantics, the graph IR, the
toolchain, the versioning model — changes through an **ADR**, and the ADR is accepted **before** the
implementation PR opens.

```text
Idea
 ↓  open a Discussion — cheap, no format, gauges whether it is already settled
Discussion
 ↓  write docs/adr/NNNN-<kebab-title>.md from the template in docs/adr/README.md
Proposed
 ↓  PR review: at least two maintainers, minimum 3 business days open for comment
Accepted  ─or─  Rejected
 ↓  implementation PRs reference "ADR-0008"; CANON is edited in the same PR as the ADR merge
Superseded (later, by a new ADR that names it)
```

Rules from [CANON §19](../CANON.md#19-documentation-conventions):

- ADRs use the template in [`docs/adr/README.md`](../adr/README.md).
- An `Accepted` ADR is **immutable**. You do not edit it; you write a new ADR that supersedes it and
  says why the original reasoning stopped holding.
- Numbering is sequential and never reused: `0008-tenant-scope-resolution.md`.
- The ADR states the alternatives that were rejected and why. An ADR with one option is a
  changelog entry, not a decision record.
- **CANON is edited only in the PR that merges the accepting ADR**, never as a side effect of a
  feature PR.

Write it with the `lattice-write-adr` skill (§11), which fills the template and wires the index.

You do **not** need an ADR to: add a doctor rule, add a DTO combinator, add an adapter, add a CLI
flag, or change an internal algorithm. When unsure, open a Discussion first — it costs an hour, and
an ADR costs a week.

---

## 10. Reporting bugs

A bug report is a request for someone else's time. Make it cheap to act on.

**Required:**

1. **A minimal reproduction.** The smallest program that fails. Strip your database, your auth, your
   business logic. Almost every LatticeJS bug reproduces in under 30 lines because the graph is
   built from a small module tree. Prefer a `pnpm dlx @latticejs/cli new repro` project pushed to a
   gist or a repo; a paste of one file is fine if it genuinely stands alone.
2. **Exact versions** — all of them, from `pnpm why @latticejs/core` plus `node -v` and your OS.
   Because the six packages are lockstep-versioned, a single version number identifies all of them;
   version *skew* between them is itself a bug worth reporting.
3. **What you expected, and what happened**, as two separate sentences.
4. **The full error** including the code (`LATTICE_SCOPE_WIDENING`, `USER_NOT_FOUND`) and the stack.
5. **`lattice doctor` output**, and `lattice graph --format=json` for anything involving wiring,
   resolution, module visibility or routing. That file is usually the whole diagnosis.

A minimal reproduction looks like this:

```ts
// repro.ts — expected: boots. actual: LATTICE_SCOPE_WIDENING at bootstrap.
import { Application, Injectable, Module, Scope, token } from "@latticejs/core"

type RequestId = { value: string }
const REQUEST_ID = token<RequestId>("RequestId")

@Injectable({ scope: Scope.Singleton, deps: [REQUEST_ID] })
class Reporter {
  constructor(private readonly id: RequestId) {}
}

@Module({
  providers: [Reporter, { provide: REQUEST_ID, useFactory: () => ({ value: "r" }), scope: Scope.Request }],
})
class AppModule {}

const app = await Application.create(AppModule)
await app.listen(3000)
```

Templates live in `.github/ISSUE_TEMPLATE/`. Security issues do **not** go in the issue tracker —
email `security@latticejs.dev`; see `SECURITY.md`.

Triage happens within **2 business days** and applies one of: `bug` (confirmed, with the failing
test committed to `packages/*/tests/regression/`), `needs-repro` (closed after 14 days of silence),
`working-as-intended` (closed with the reasoning, and usually a docs issue opened), or `design`
(promoted to a Discussion or an ADR).

---

## 11. Claude Code skills

Project skills live in `.claude/skills/` and encode this repo's conventions so an agent does not
have to rediscover them. **Invoke the matching skill before doing the work, not after** — they
mostly exist to stop the failure modes listed in §8.2.

| Skill | Invoke when | What it does for you |
| --- | --- | --- |
| `lattice-add-provider` | Adding a service, repository or any provider | Picks the token form (`token<T>()` vs class), picks the scope and checks it against the widening rules, writes the `deps` array in all three authoring forms, generates the unit test |
| `lattice-add-module` | Creating a feature module | Scaffolds `kebab-case.ts` files, decides the public/internal visibility split, writes `exports`, adds both `@Module` and `defineModule` fixtures |
| `lattice-add-route` | Adding an HTTP endpoint | Writes the controller method and the equivalent `router.get(...)` form, wires the DTO contract, adds the `RouteNode` parity case and an `httpTestClient` test |
| `lattice-add-dto` | Defining or changing a contract | Builds the `dto()` schema, the `Infer<>` type test, the `jsonSchema()` snapshot, and the accept/reject case sets |
| `lattice-graph-debug` | A bootstrap failure: cycle, unresolved token, scope widening, unexported provider | Dumps and reads the graph, walks the reported path, and — importantly — checks whether our *error message* is good enough, since a vague one is itself a bug |
| `lattice-new-package` | Creating a package or an adapter | `package.json` with the correct `exports` map and peer ranges, `tsup.config.ts`, `tsconfig.json` and its solution reference, and the boundary rules. Stops and asks if you are about to create a seventh public package |
| `lattice-write-adr` | Proposing or recording a decision (§9) | Fills the template, forces the rejected-alternatives section, allocates the number, updates the index |
| `lattice-test-suite` | Writing tests, or unsure which layer a test belongs in | Applies [TESTING](./TESTING.md): picks the layer, picks colocated vs `tests/`, wires `createTestApp` with typed overrides, adds the conformance case if an adapter is involved |
| `lattice-release` | Cutting a release, writing a changeset, or rolling one back | Applies [RELEASE](./RELEASE.md): bump selection, changeset copy, the checklist, the untag procedure |
| `lattice-plan-progress` | Starting or finishing a work package | Locates `P<phase>-<NN>`, verifies its **Depends on**, checks the stated exit criteria before ticking a `- [ ]`, and refuses to rescope silently |

If two apply, invoke the more specific one first: `lattice-add-route` before `lattice-add-dto` when
you are adding an endpoint that needs a new contract.

---

## 12. Good first issues

Drawn from the phase 1 work packages in
[`docs/plan/03-phase-1-mvp.md`](../plan/03-phase-1-mvp.md). Each is small, self-contained, has
unambiguous acceptance criteria, and does not block anyone else. Claim one by commenting on its
issue.

| Issue | Milestone / package | What you will touch | Done when |
| --- | --- | --- | --- |
| **Add the remaining scalar DTO combinators** — `uuid()`, `date()`, `literal()`, `enum()` | M1.3 · `data` | `packages/data/src/dto/scalars/*.ts` + colocated tests | Each has an accept set, a reject set, a `jsonSchema()` case and an `Infer<>` assertion in `dto-types.test-d.ts` |
| **Make `lattice routes` output deterministic** | M1.6 · `cli` | `packages/cli/src/commands/routes.ts` | Rows sort by path then method; column widths derive from content; the stdout snapshot is stable across runs and platforms |
| **Improve `LATTICE_PROVIDER_NOT_EXPORTED`** | M1.2 · `core` | `packages/core/src/errors/`, graph validator | The message names the provider, the owning module, the importing module, the source file, and the exact `exports: [...]` line to add. Snapshot in `errors.snap` |
| **404 vs 405 in the radix router** | M1.4 · `http` | `packages/http/src/router/` | A path that exists under another method returns 405 with an `Allow` header; a path that does not exist returns 404. Unit tests for both, plus a conformance case |
| **`env.number().default()` error aggregation** | M1.5 · `core` | `packages/core/src/config/` | An invalid environment reports **every** violation at once with variable names and expected types, not just the first |
| **Doctor rule: unused providers** | M1.6 · `devtools` | `packages/devtools/src/doctor/rules/unused-provider.ts` | Flags providers with no inbound `DependencyEdge` and no controller/handler reference; the message says how to remove or export it; false-positive test for conditional providers |
| **Doctor rule: route with no contract** | M1.6 · `devtools` | `packages/devtools/src/doctor/rules/route-without-contract.ts` | Warns on any `RouteNode` with a body-bearing method and no DTO; includes a remediation clause; ordered correctly by severity |
| **Add parity fixtures for guards and interceptors** | M1.4 · `http` | `packages/http/tests/fixtures/{decorator,define}-app/` | Both authoring styles produce byte-identical `RouteNode`s; the case is in `graph-equivalence.test.ts` |
| **Trailing-slash and percent-decoding normalisation** | M1.4 · `http` | `packages/http/src/router/normalize-path.ts` | `/users/` and `/users` match one route; `%2F` in a param decodes without splitting segments; table-driven unit test |
| **`lattice generate dto <name>`** | M1.6 · `cli` | `packages/cli/src/generators/dto.ts` | Emits a `kebab-case.ts` file with one primary export, wires it into the module, and the generated file passes `pnpm lint` unmodified |
| **Document every `LATTICE_*` code** | M1.5 · `docs` | `docs/guides/errors.md` | `error-codes.test.ts` passes: every code emitted in the monorepo appears in the registry **and** in the guide, with a cause and a fix |
| **Cold-start bench harness on Node 20.11** | M1.7 · `benchmarks` | `benchmarks/bootstrap/` | Median of 20 runs reported for the CI matrix floor as well as 24.x; results recorded in `benchmarks/RESULTS.md` |

Two of these — the doctor rules and the error-message issue — are the fastest way to understand the
Application Graph, because they force you to read it. Start there if you want to go deeper
afterwards.

---

## 13. Where to go next

| I want to… | Read |
| --- | --- |
| Understand the architecture | [`docs/plan/01-architecture.md`](../plan/01-architecture.md) |
| Know what ships when | [`docs/plan/02-roadmap.md`](../plan/02-roadmap.md) |
| Write code the way this repo writes code | [CODEGUIDE](./CODEGUIDE.md) |
| Know what tests my change owes | [TESTING §11](./TESTING.md#11-what-each-kind-of-contribution-must-test) |
| Cut a release or write a changeset | [RELEASE](./RELEASE.md) |
| Understand the workspace, build and CI wiring | [`docs/plan/07-repo-structure.md`](../plan/07-repo-structure.md) |
| Know why a contentious thing is the way it is | [`docs/adr/`](../adr/README.md) |
