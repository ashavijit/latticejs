---
name: lattice-new-package
description: Use when the request is to create a new package, workspace, adapter, plugin or integration in the LatticeJS monorepo — "new package", "add @latticejs/x", "scaffold a package", "adapter for fastify/postgres/redis/kafka", "seventh package", "split this out into its own package", "add a subpath export", "wire up package.json/tsup/tsconfig/exports map". Enforces the CANON six-package rule (a seventh public package needs an ADR — stop and ask), routes the work to adapters/ or a subpath instead, and gives the exact scaffolding, exports map, boundary-lint entry, changeset and CI wiring to copy.
---

# Create a package or adapter in the LatticeJS monorepo

Read [`docs/CANON.md`](../../../docs/CANON.md) §2 and §14–16 and
[`docs/plan/07-repo-structure.md`](../../../docs/plan/07-repo-structure.md) §5–§8 before writing files.
This skill is the procedure; those documents are the specification.

## Step 0 — Decide whether a package may exist at all (blocking)

`packages/` is closed. It contains exactly seven directories and will keep containing exactly seven
until an ADR says otherwise: `core`, `http`, `data`, `events`, `devtools`, `cli`, `latticejs`.

Route the request with this table before touching the filesystem:

| What was asked for | Where it actually goes |
| --- | --- |
| Integration with a concrete technology (Fastify, Postgres, Redis, Kafka, NATS, Mongo, Bun) | `adapters/<name>/`, published as `@latticejs/adapter-<name>` |
| A testing kit, an OpenAPI emitter, a workflow runner — new *capability* of an existing area | Subpath export of the owning package, e.g. `@latticejs/core/testing` (see [`docs/plan/04-phase-2.md`](../../../docs/plan/04-phase-2.md) P2-09) |
| Shared helper used by two packages | Duplicate it, or move it into `core/src/internal/`. There is no `@latticejs/utils` |
| Example app | `examples/<name>/`, `"private": true`, never published |
| Benchmark | `benchmarks/`, one file, not a package |
| A genuinely new public package (an eighth workspace under `packages/`) | **Stop.** Requires an accepted ADR |

If and only if the answer is the last row:

> **Halt and ask the user.** Say: "Adding a public package beyond the six is a CANON §2 change and
> requires an accepted ADR. I can draft `docs/adr/NNNN-<title>.md` proposing it — confirm and I will
> use the `lattice-write-adr` skill. I will not scaffold `packages/<name>/` before that ADR is
> Accepted and CANON §2 is updated in the same PR."

Do not scaffold "just to show what it would look like". A directory under `packages/` that exists is
a directory someone will publish.

## Step 1 — Adapter scaffold (the common case)

Name: directory `adapters/fastify/`, package `@latticejs/adapter-fastify`. Files, all required:

```text
adapters/fastify/
├── src/
│   ├── index.ts                  re-exports only
│   ├── fastify-adapter.ts        the primary export, kebab-case, one per file
│   └── internal/                 never in the exports map
├── test/
│   ├── conformance.test.ts       runs the shared suite (Step 5)
│   └── fastify-adapter.test.ts
├── package.json
├── tsconfig.json
├── tsconfig.build.json
├── tsup.config.ts
└── README.md
```

Copy `packages/core/tsconfig.json`, `packages/core/tsconfig.build.json` and
`packages/core/tsup.config.ts` verbatim — they are already correct and contain no package-specific
values. Then write `package.json`:

```jsonc
{
  "name": "@latticejs/adapter-fastify",
  "version": "0.1.0",
  "description": "HttpAdapter implementation over Fastify.",
  "type": "module",
  "license": "MIT",
  "engines": { "node": ">=20.11" },
  "files": ["dist"],
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "require": "./dist/index.cjs"
    },
    "./package.json": "./package.json"
  },
  "scripts": {
    "build": "tsup && tsc -p tsconfig.build.json --emitDeclarationOnly",
    "dev": "tsup --watch",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run --coverage"
  },
  "peerDependencies": { "@latticejs/http": ">=0.1.0 <1.0.0" },
  "dependencies": { "fastify": "^5.1.0" },
  "devDependencies": {
    "@latticejs/http": "workspace:*",
    "tsup": "^8.3.5",
    "typescript": "^5.6.3"
  },
  "publishConfig": { "access": "public" }
}
```

Non-negotiable rules encoded above:

- An adapter takes a **peer** range on the one package it adapts, plus the same package as a
  `workspace:*` devDependency. Never a hard dependency (CANON §15: adapters version independently).
- An adapter adapts **exactly one** package. `adapter-redis` implementing both `CacheAdapter` and
  `TransportAdapter` is allowed because both interfaces come from packages it peers on — two peers
  is the maximum, and the second one needs a line in the PR description.
- `"types"` is the first key in every condition block. TypeScript takes the first match.
- No `"./*"` wildcard subpath ever: it would make `src/internal/` reachable (CANON §18).
- Keep the `.js`/`.cjs` extension convention identical to `packages/core/package.json`. If that
  package ever moves to `.mjs`, every package moves in the same PR.

## Step 2 — Subpath exports (when extending an existing package)

Adding a subpath to one of the six is a **cross-package boundary change**: it needs an ADR
([`docs/adr/README.md`](../../../docs/adr/README.md), "When an ADR is required"). Once accepted,
four edits, all in the same commit:

1. `packages/<pkg>/src/<area>.ts` — a re-export-only entry file.
2. `packages/<pkg>/tsup.config.ts` — add the entry, and set `splitting: true` so the shared core is
   not duplicated into each subpath bundle.
3. `packages/<pkg>/package.json` — add the `"./<area>"` block, `types` first.
4. `tsconfig.base.json` — add `"@latticejs/<pkg>/<area>"` to `paths` for the editor and Vitest.

## Step 3 — Boundary enforcement

`eslint.config.js` holds the dependency table from CANON §2 in `ALLOWED`, and
`scripts/check-boundaries.ts` imports the same object, so lint and CI cannot drift. For a package
under `packages/`, add one key:

```js
export const ALLOWED = {
  core: [],
  data: ["core"],
  http: ["core", "data"],
  events: ["core", "data"],
  devtools: ["core"],
  cli: ["core", "devtools"],
  latticejs: ["core", "data", "http", "events", "devtools", "cli"],
}
```

Adapters are **not** listed there — `boundaryZones` is generated from `ALLOWED` for
`packages/*/src` only. `scripts/check-boundaries.ts` covers adapters with three assertions you must
keep passing: an adapter imports at most the package(s) it peers on; every imported `@latticejs/*`
specifier appears in `peerDependencies` (never `dependencies`); and no adapter imports another
adapter. Run `pnpm boundary` after scaffolding — a green run is the proof, not a reading of the code.

Also add the tsconfig project reference so `tsc --build` orders correctly:

```jsonc
// adapters/fastify/tsconfig.json
{ "references": [{ "path": "../../packages/http" }] }
// tsconfig.json (root solution file) — add
{ "path": "./adapters/fastify" }
```

## Step 4 — Workspace and CI wiring

`pnpm-workspace.yaml` already globs `adapters/*`, so no edit is needed there. Verify the rest:

- [ ] `pnpm install` links the new workspace (`pnpm ls -r --depth -1 | grep adapter-fastify`).
- [ ] `pnpm build` builds it (turbo picks up any workspace with a `build` script).
- [ ] `pnpm boundary` passes.
- [ ] `pnpm exports` passes — `scripts/check-exports.ts` imports and requires every subpath from
      outside the workspace; an `exports` key with no matching `dist/` file fails here, not in prod.
- [ ] `.github/workflows/ci.yml` needs an edit **only** if the adapter requires a service container
      (Postgres, Redis, Kafka). Add the `services:` block to the `test` job and gate the suite on
      `process.env.CI_HAS_<SERVICE>` so a laptop run skips instead of failing.
- [ ] `.changeset/config.json` needs **no** edit: adapters stay outside the seven-package `fixed`
      group on purpose. Adding an adapter to `fixed` is a CANON §15 violation.

## Step 5 — Tests before the first feature

Every adapter earns the `@latticejs/` name by passing the conformance suite for its interface. The
suites are owned by the package that owns the interface:

| Interface | Suite | Assertions |
| --- | --- | --- |
| `HttpAdapter` | `packages/http/test/adapter/conformance.ts` | 22 |
| `EventTransport` | `packages/events/test/conformance/transport.spec.ts` | see P2-02 |
| `DatabaseAdapter` | `packages/data/test/conformance/database.spec.ts` | 31 |
| `CacheAdapter` | `packages/data/test/conformance/cache.spec.ts` | see P2-05 |

```ts
// adapters/fastify/test/conformance.test.ts
import { runHttpAdapterConformance } from "@latticejs/http/test/adapter/conformance"
import { fastifyAdapter } from "../src/fastify-adapter.js"

runHttpAdapterConformance({ name: "fastify", create: () => fastifyAdapter() })
```

Coverage bar for an adapter is 80% lines (CANON §16). See
[`lattice-test-suite`](../lattice-test-suite/SKILL.md) for the layer rules and commands.

## Step 6 — Changeset

A new package ships with a `minor` changeset naming only itself:

```md
---
"@latticejs/adapter-fastify": minor
---

Add the Fastify HTTP adapter. Passes the 22-assertion `HttpAdapter` conformance suite; select it
with `Application.create(AppModule, { http: { adapter: fastifyAdapter() } })`.
```

Never include one of the six in an adapter's changeset unless their source actually changed —
a `fixed` group member in the frontmatter versions all seven. See
[`lattice-release`](../lattice-release/SKILL.md).

## Checklist

- [ ] Step 0 table applied; nothing new was created under `packages/` without an accepted ADR.
- [ ] Directory is `adapters/<name>/`, package is `@latticejs/adapter-<name>`.
- [ ] `src/index.ts` re-exports only; every other file is `kebab-case.ts` with one primary export.
- [ ] `src/internal/` exists and appears in no `exports` key.
- [ ] `exports` map has `types` first in every block, no `"./*"`, plus `"./package.json"`.
- [ ] Peer range on the adapted package; `workspace:*` devDependency; no hard `@latticejs/*` dep.
- [ ] tsconfig `references` added, root solution file updated.
- [ ] `pnpm install && pnpm build && pnpm typecheck && pnpm lint && pnpm boundary && pnpm exports` all green.
- [ ] Conformance suite imported and passing; coverage ≥ 80% lines.
- [ ] Changeset written, adapter only, not in the `fixed` group.
- [ ] `docs/packages/adapters.md` gained a row for the new adapter, in the same PR (CANON §16).
