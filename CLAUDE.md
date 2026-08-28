# LatticeJS — Working Agreement for Claude Code

**LatticeJS** is a modular TypeScript application runtime: NestJS-class capability, built around a
first-class **Application Graph** instead of scattered decorator metadata.

Implemented and tested: all six CANON packages — `core`, `http`, `data`, `events`
(incl. workflows + queues), `cli`, `devtools` — plus the `latticejs` meta-package and four
adapters (`adapters/{redis,postgres,fastify,nats}`): 302 tests, CI with real service
containers, changesets, benchmarks, WebSockets, and a Next.js + MDX documentation site
under `docs-site/` that renders `docs/` directly.
`docs/packages/*.md` are rewritten from the implementation and accurate as of 2026-08-23;
`docs/plan/STATUS.md` is the live status page. The numbered plan files are historical.

---

## Read this first

| File | Why |
| --- | --- |
| [`docs/CANON.md`](docs/CANON.md) | **Single source of truth.** Package boundary, DI scopes, decorator strategy, toolchain, phases, naming, quality bars. |
| [`docs/plan/STATUS.md`](docs/plan/STATUS.md) | **What is actually built and what is next.** Supersedes the generated phase plans' status claims. |
| [`docs/plan/00-overview.md`](docs/plan/00-overview.md) | Positioning and the index of every other document. |
| [`docs/plan/01-architecture.md`](docs/plan/01-architecture.md) | Runtime architecture and the Application Graph IR. |
| [`docs/guides/CODEGUIDE.md`](docs/guides/CODEGUIDE.md) | How code in this repo is written. |
| [`docs/adr/`](docs/adr/) | Why the contentious decisions went the way they did. |
| [`raw.md`](raw.md) | The original brainstorm. Historical input, **not** authoritative. |

If a document contradicts `docs/CANON.md`, CANON wins. Changing a CANON decision requires an ADR
first — never edit CANON as a side effect of another task.

---

## Hard rules

1. **Six public packages, no more:** `core`, `http`, `data`, `events`, `devtools`, `cli` (plus the
   `latticejs` meta-package). Anything else is an adapter under `adapters/` or a plugin. Adding a
   seventh public package requires an ADR — stop and ask.
2. **Dependency direction is enforced.** `core` imports nothing internal. `devtools` sees only
   `core`. See CANON §2.
3. **Standard TC39 decorators only.** No `reflect-metadata`, no `experimentalDecorators`, no
   `emitDecoratorMetadata`, and **no parameter decorators** (they do not exist in the proposal).
   Constructor dependencies are declared via `@Injectable({ deps: [...] })`, `static deps = [...]`,
   or the `inject:` array in `defineService()`.
4. **Dual authoring API.** Every capability works via decorators *and* via `defineX()`, and both must
   produce identical graph nodes. Ship the parity test with the feature.
5. **The graph is the IR.** If a feature can't be represented as graph nodes/edges, it isn't a
   framework feature yet. The graph is JSON-serializable and frozen after bootstrap.
6. **`container.resolve()`**, never `get()`.
7. **`@latticejs/core` has zero runtime dependencies.** Every dependency elsewhere is justified in
   the PR.
8. **No `any` in public signatures.** Use `unknown` plus a narrowing helper.

---

## Skills

Project skills live in `.claude/skills/`. Invoke the matching one before doing the work:

| Skill | Use for |
| --- | --- |
| `lattice-add-provider` | Adding a service/provider, picking a token and scope |
| `lattice-add-module` | Creating a feature module and its visibility split |
| `lattice-add-route` | Adding an HTTP endpoint with its DTO contract |
| `lattice-add-dto` | Defining or changing a contract |
| `lattice-graph-debug` | Bootstrap/wiring failures: cycles, unresolved tokens, scope widening |
| `lattice-new-package` | Creating a package or adapter in the monorepo |
| `lattice-write-adr` | Proposing or recording an architecture decision |
| `lattice-test-suite` | Writing tests at the right layer |
| `lattice-release` | Changesets, versioning, publishing |
| `lattice-plan-progress` | Working from the phase plans and ticking work packages |

---

## Toolchain

Node >= 20.11 · TypeScript 5.6+ strict · ESM source, dual ESM/CJS output · pnpm workspaces +
Turborepo · tsup for JS, `tsc --emitDeclarationOnly` for types · Vitest · Biome (lint + format + import
sorting) · Changesets with fixed versioning across the six packages.

Commands:

```bash
pnpm install
pnpm dev            # turbo watch across packages
pnpm test           # vitest
pnpm build          # tsup + dts
pnpm check          # biome: lint + format + import order + package boundaries
pnpm check:fix      # biome, applying safe fixes
pnpm verify         # check + typecheck + tests, what CI runs
```

---

## Conventions that get caught in review

- Files are `kebab-case.ts`, one primary export each; `index.ts` re-exports only.
- Internal-only code lives in `src/internal/` and never appears in the package `exports` map.
- Public factories are `defineX()`; decorators are `PascalCase`.
- Graph types end in `Node` / `Edge`.
- Error codes are `SCREAMING_SNAKE_CASE` and never change once shipped.
- Bootstrap errors must name the file, the module, and the fix. A vague error message is a bug.
- Public API change ⇒ changeset **and** doc update in the same PR.
- Coverage bars: 90% lines on `core` and `data`, 80% elsewhere.
- Perf budgets: cold start < 100 ms for the MVP app; HTTP overhead < 15% over the raw adapter.

---

## Working on the plan itself

Plan files use `- [ ]` checkboxes per task. Tick them only when the work package's stated exit
criteria actually pass — see `.claude/skills/lattice-plan-progress/`. Do not silently rescope a work
package; add a new one or write an ADR.
