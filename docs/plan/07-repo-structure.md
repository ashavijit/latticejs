# Repository Structure and Tooling

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

The monorepo layout, what lives in every folder, and the exact configuration for pnpm, Turborepo, TypeScript, tsup, ESLint, CI and Changesets.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

> Implements [CANON](../CANON.md) §14 (layout), §15 (toolchain), §16 (quality bars) and §18 (naming).
> Related: [Architecture](./01-architecture.md) for the layering these boundaries encode,
> [CLI & devtools](./06-cli-and-devtools.md) for what `packages/cli` builds,
> [Testing & quality](./08-testing-and-quality.md) for coverage gates.
> Package specs: [core](../packages/core.md) · [http](../packages/http.md) ·
> [data](../packages/data.md) · [events](../packages/events.md) ·
> [devtools](../packages/devtools.md) · [cli](../packages/cli.md).

---

## 1. Annotated directory tree

```text
lattice/
│
├── packages/                        the seven published packages (six + meta)
│   │
│   ├── core/                        @latticejs/core — zero runtime dependencies
│   │   ├── src/
│   │   │   ├── application/         Application.create, ApplicationRef, builder, boot phases
│   │   │   ├── module/              module registry, dynamic modules, visibility resolution
│   │   │   ├── di/                  container, token table, scopes, resolution stack, disposal
│   │   │   ├── metadata/            decorator store, define*() records, source capture
│   │   │   ├── graph/               node/edge types, ids, lower.ts, validate/, freeze.ts
│   │   │   ├── lifecycle/           hook runner, topological ordering, signal + shutdown
│   │   │   ├── context/             Context type, AsyncLocalStorage carrier, correlation ids
│   │   │   ├── config/              config primitives core needs (ports, log level)
│   │   │   ├── errors/              AppError, LatticeError, wire format, error codes registry
│   │   │   ├── plugin/              definePlugin, PluginRegistry, plugin ordering
│   │   │   ├── internal/            never exported; helpers, stable-stringify, sha256
│   │   │   └── index.ts             re-exports only
│   │   ├── test/                    unit + fixtures/ (decorator-app, define-app pairs)
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── tsup.config.ts
│   │
│   ├── http/                        @latticejs/http — depends on core, data
│   │   └── src/
│   │       ├── router/              radix tree, path normalization, conflict detection
│   │       ├── controller/          @Controller/@Get decorators + defineController
│   │       ├── pipeline/            nine stage files + onError chain
│   │       ├── guards/              Guard interface, built-ins
│   │       ├── interceptors/        Interceptor interface, built-ins (cache, timeout, logging)
│   │       ├── binding/             @Param/@Query/@Body extraction, RouteBinding lowering
│   │       ├── serialization/       content negotiation, DTO.serialize wiring
│   │       ├── openapi/             RouteNode[] + schemas.json → OpenAPI 3.1 document
│   │       ├── adapters/            node-http (default) + HttpAdapter interface
│   │       ├── internal/
│   │       └── index.ts
│   │
│   ├── data/                        @latticejs/data — depends on core; four subpaths
│   │   └── src/
│   │       ├── dto/                 schema core, parse/safeParse, Infer, standard-schema bridge
│   │       ├── database/            Database, Repository, transaction handle, DatabaseAdapter
│   │       ├── cache/               CacheManager, key strategy, CacheAdapter
│   │       ├── config/              defineConfig, env helpers, ConfigSource, secret redaction
│   │       ├── internal/
│   │       ├── index.ts             re-exports all four areas
│   │       ├── dto.ts               subpath entry → ./dto
│   │       ├── database.ts          subpath entry → ./database
│   │       ├── cache.ts             subpath entry → ./cache
│   │       └── config.ts            subpath entry → ./config
│   │
│   ├── events/                      @latticejs/events — depends on core, data
│   │   └── src/
│   │       ├── bus/                 EventBus, in-memory transport, subscription registry
│   │       ├── event/               event() contract factory, versioning, EventNode lowering
│   │       ├── handlers/            @On decorator + defineHandler, concurrency control
│   │       ├── outbox/              outbox table schema, writer, relay, claim/ack protocol
│   │       ├── retry/               backoff policies, attempt tracking, dead-letter routing
│   │       ├── scheduler/           cron + interval triggers, leader election hook
│   │       ├── queue/               queue abstraction over TransportAdapter
│   │       ├── workflow/            phase 3: step runner, saga compensation, persistence
│   │       ├── internal/
│   │       └── index.ts
│   │
│   ├── devtools/                    @latticejs/devtools — depends on core ONLY
│   │   └── src/
│   │       ├── analysis/            graph queries: reachability, fan-in/out, cycles, unused
│   │       ├── doctor/              DoctorRule interface + the shipped rule set
│   │       ├── explorer/            route/module/provider table renderers (text + JSON)
│   │       ├── mermaid/             graph → Mermaid, with cluster-by-module
│   │       ├── health/              health registry + /health handler factory (adapter-free)
│   │       ├── otel/                OpenTelemetry wiring, span naming conventions
│   │       ├── internal/
│   │       └── index.ts
│   │
│   ├── cli/                         @latticejs/cli — depends on core, devtools
│   │   ├── src/
│   │   │   ├── commands/            one file per command: new, generate, dev, build, start,
│   │   │   │                        graph, routes, modules, doctor
│   │   │   ├── templates/           scaffolds for `new` and `generate` (ejs-free, string-based)
│   │   │   ├── dev-server/          watcher, incremental rebuild, restart policy
│   │   │   ├── build/               graph.json/routes.json/providers.json/schemas.json emitters
│   │   │   ├── ui/                  boot summary, tables, ✓/⚠/❌ formatting, colour policy
│   │   │   ├── internal/            optional-package.ts (dynamic http/data/events loading)
│   │   │   └── index.ts
│   │   └── bin/lattice.js           #!/usr/bin/env node shim
│   │
│   └── latticejs/                   meta-package; re-exports the six, no logic of its own
│       └── src/index.ts
│
├── adapters/                        independently versioned, peer-dep on one core package
│   ├── fastify/                     HttpAdapter over Fastify
│   ├── express/                     HttpAdapter over Express
│   ├── postgres/                    DatabaseAdapter + outbox storage + migrate command
│   ├── mongodb/                     DatabaseAdapter
│   ├── redis/                       CacheAdapter + TransportAdapter (pub/sub)
│   ├── kafka/                       TransportAdapter
│   └── nats/                        TransportAdapter
│
├── examples/                        real apps, built and smoke-tested in CI
│   ├── rest-api/                    the cold-start and overhead benchmark subject
│   ├── microservice/                events + outbox, no HTTP surface beyond /health
│   ├── saas/                        tenant-scoped DI, per-tenant database routing
│   └── event-driven/                outbox → Kafka → handlers → DLQ, end to end
│
├── benchmarks/
│   ├── cold-start.bench.ts          asserts < 100 ms for examples/rest-api
│   ├── http-overhead.bench.ts       autocannon vs raw node:http, asserts < 15%
│   ├── di-resolve.bench.ts          mitata: singleton/request/transient resolve cost
│   ├── graph-build.bench.ts         mitata: phases 2–4 at 10/100/1000 providers
│   └── baselines/main.json          committed baseline the regression job compares against
│
├── docs/
│   ├── CANON.md                     single source of truth — never edited casually
│   ├── plan/                        00-overview … 09-roadmap (this file is 07)
│   ├── packages/                    per-package specs: core.md, http.md, data.md, …
│   ├── guides/                      task-shaped user docs
│   └── adr/                         README.md (template) + NNNN-title.md, immutable once accepted
│
├── scripts/
│   ├── check-boundaries.ts          import-graph enforcement (CI job `boundary`)
│   ├── check-exports.ts             every subpath in exports resolves and type-checks
│   └── bench-compare.ts             current run vs benchmarks/baselines/main.json
│
├── .changeset/
│   ├── config.json                  fixed versioning group
│   └── *.md                         pending changesets
│
├── .github/
│   ├── workflows/ci.yml             lint · typecheck · test · build · boundary · bench
│   ├── workflows/release.yml        changesets → version PR → publish
│   └── PULL_REQUEST_TEMPLATE.md     "Changeset added? Docs updated? Dependency justified?"
│
├── .vscode/settings.json            workspace TS SDK, format on save
├── eslint.config.js                 ESLint 9 flat config, incl. the boundary rule
├── prettier.config.js
├── tsconfig.base.json               the one place compiler options are decided
├── tsconfig.json                    solution file: references every package
├── vitest.workspace.ts
├── pnpm-workspace.yaml
├── turbo.json
├── package.json                     root: private, scripts only
├── LICENSE                          MIT
└── README.md
```

Rules that the tree encodes:

| Rule | Why |
| --- | --- |
| `src/internal/` exists in every package | [CANON §18](../CANON.md#18-naming-and-style-rules): internal exports never appear in the `exports` map |
| `index.ts` contains only re-exports | Keeps the public surface diffable in one file per package |
| No `utils/` folder anywhere | "Utils" attracts unrelated code; helpers live next to their consumer or in `internal/` |
| `adapters/` is a sibling of `packages/`, not a child | Adapters version independently; the split makes the release config trivial |
| `benchmarks/baselines/main.json` is committed | Regression detection needs a checked-in reference, not a cache |

---

## 2. `pnpm-workspace.yaml`

```yaml
packages:
  - "packages/*"
  - "adapters/*"
  - "examples/*"
  - "benchmarks"

# Isolated linking: a package can only import what it declares in package.json.
# This is enforcement layer 1 for the dependency graph (see docs/plan/01-architecture.md §6.2).
nodeLinker: isolated

# One version of every shared dev dependency across the workspace.
catalog:
  typescript: "^5.6.3"
  tsup: "^8.3.5"
  vitest: "^2.1.8"
  "@vitest/coverage-v8": "^2.1.8"
  eslint: "^9.15.0"
  "typescript-eslint": "^8.16.0"
  "eslint-plugin-import-x": "^4.5.0"
  prettier: "^3.4.1"
  "@changesets/cli": "^2.27.10"
  turbo: "^2.3.3"
  autocannon: "^8.0.0"
  mitata: "^1.0.34"
  "@types/node": "^22.10.1"

# Adapters must not silently pull a core version into their own dependency tree.
peerDependencyRules:
  allowedVersions:
    "@latticejs/core": "*"

onlyBuiltDependencies:
  - esbuild
```

Every package uses the catalog rather than pinning its own copy:

```jsonc
// packages/core/package.json (devDependencies excerpt)
"devDependencies": {
  "tsup": "catalog:",
  "typescript": "catalog:",
  "vitest": "catalog:"
}
```

---

## 3. `turbo.json`

```json
{
  "$schema": "https://turbo.build/schema.json",
  "ui": "stream",
  "globalDependencies": ["tsconfig.base.json", "eslint.config.js", "pnpm-lock.yaml"],
  "globalEnv": ["NODE_ENV", "CI"],
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "package.json", "tsconfig.json", "tsup.config.ts"],
      "outputs": ["dist/**"]
    },
    "typecheck": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "test/**", "tsconfig.json"],
      "outputs": ["*.tsbuildinfo"]
    },
    "lint": {
      "inputs": ["src/**", "test/**", "eslint.config.js"],
      "outputs": []
    },
    "test": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "test/**", "vitest.config.ts"],
      "outputs": ["coverage/**"]
    },
    "test:watch": {
      "cache": false,
      "persistent": true
    },
    "bench": {
      "dependsOn": ["^build"],
      "cache": false,
      "outputs": ["bench-results/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    }
  }
}
```

Root scripts:

```jsonc
// package.json (root)
{
  "name": "lattice",
  "private": true,
  "packageManager": "pnpm@9.14.2",
  "engines": { "node": ">=20.11" },
  "scripts": {
    "build": "turbo run build",
    "typecheck": "turbo run typecheck",
    "lint": "turbo run lint",
    "test": "turbo run test",
    "bench": "turbo run bench",
    "boundary": "tsx scripts/check-boundaries.ts",
    "exports": "tsx scripts/check-exports.ts",
    "changeset": "changeset",
    "release": "turbo run build && changeset publish"
  }
}
```

`dependsOn: ["^build"]` on `typecheck` and `test` is deliberate: packages consume each other's
built `.d.ts`, not each other's source, so a broken public type fails in the consumer exactly as it
would for a user.

---

## 4. TypeScript strategy

Three layers: one base file that decides everything, per-package files that only declare inputs and
references, and a root solution file for editor-wide project awareness.

### 4.1 `tsconfig.base.json`

```json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",

    "strict": true,
    "exactOptionalPropertyTypes": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "useUnknownInCatchVariables": true,

    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "experimentalDecorators": false,
    "emitDecoratorMetadata": false,

    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "composite": true,
    "incremental": true,

    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["node"],

    "paths": {
      "@latticejs/core": ["./packages/core/src/index.ts"],
      "@latticejs/http": ["./packages/http/src/index.ts"],
      "@latticejs/data": ["./packages/data/src/index.ts"],
      "@latticejs/data/dto": ["./packages/data/src/dto.ts"],
      "@latticejs/data/database": ["./packages/data/src/database.ts"],
      "@latticejs/data/cache": ["./packages/data/src/cache.ts"],
      "@latticejs/data/config": ["./packages/data/src/config.ts"],
      "@latticejs/events": ["./packages/events/src/index.ts"],
      "@latticejs/devtools": ["./packages/devtools/src/index.ts"],
      "@latticejs/cli": ["./packages/cli/src/index.ts"]
    }
  },
  "exclude": ["**/node_modules", "**/dist"]
}
```

`experimentalDecorators: false` is the line that makes
[CANON §4](../CANON.md#decorator-decision-important) real: TC39 standard decorators, no
`reflect-metadata`, explicit `@Inject` tokens.

`paths` exists for the editor and for `vitest`, **not** for the build. tsup and `tsc --build` resolve
through `exports` maps so that what CI compiles is what npm publishes.

### 4.2 Per-package `tsconfig.json`

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "./src",
    "outDir": "./dist",
    "tsBuildInfoFile": "./dist/.tsbuildinfo"
  },
  "include": ["src/**/*.ts"],
  "references": [
    { "path": "../core" },
    { "path": "../data" }
  ]
}
```

That example is `packages/http/tsconfig.json`. The `references` array is the same table as the
dependency rules, and `scripts/check-boundaries.ts` asserts the two agree — a package that imports
`@latticejs/data` without referencing `../data` fails CI.

`tsconfig.test.json` per package widens `include` to `test/**` and drops `composite`.

### 4.3 Root solution file

```json
{
  "files": [],
  "references": [
    { "path": "./packages/core" },
    { "path": "./packages/data" },
    { "path": "./packages/http" },
    { "path": "./packages/events" },
    { "path": "./packages/devtools" },
    { "path": "./packages/cli" },
    { "path": "./packages/latticejs" }
  ]
}
```

`pnpm typecheck` is `tsc --build --pretty` from the root: correct order for free, incremental after
the first run, ~4 s warm across the seven packages.

---

## 5. Build: tsup, dual ESM/CJS, subpath exports

JS is bundled by tsup (esbuild); types come from `tsc --emitDeclarationOnly`, because esbuild does
not type-check and we will not ship declarations that nothing verified.

### 5.1 `packages/data/tsup.config.ts`

```ts
import { defineConfig } from "tsup"

export default defineConfig({
  entry: {
    index: "src/index.ts",
    dto: "src/dto.ts",
    database: "src/database.ts",
    cache: "src/cache.ts",
    config: "src/config.ts",
  },
  format: ["esm", "cjs"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  splitting: true,          // shared chunks between subpaths; no duplicated schema core
  treeshake: true,
  sourcemap: true,
  clean: true,
  dts: false,               // types come from tsc, see the build script below
  external: [/^@latticejs\//],
  outExtension: ({ format }) => ({ js: format === "esm" ? ".mjs" : ".cjs" }),
})
```

```jsonc
// packages/data/package.json (scripts)
"scripts": {
  "build": "tsup && tsc -p tsconfig.build.json --emitDeclarationOnly --outDir dist",
  "typecheck": "tsc -p tsconfig.json --noEmit",
  "lint": "eslint src test",
  "test": "vitest run --coverage"
}
```

`splitting: true` matters here specifically: `dto`, `database`, `cache` and `config` all use the
error base and the schema primitives, and without shared chunks a consumer importing two subpaths
would ship two copies.

### 5.2 `packages/data/package.json` exports map

```json
{
  "name": "@latticejs/data",
  "version": "0.1.0",
  "type": "module",
  "sideEffects": false,
  "engines": { "node": ">=20.11" },
  "files": ["dist", "README.md", "CHANGELOG.md"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs"
    },
    "./dto": {
      "types": "./dist/dto.d.ts",
      "import": "./dist/dto.mjs",
      "require": "./dist/dto.cjs"
    },
    "./database": {
      "types": "./dist/database.d.ts",
      "import": "./dist/database.mjs",
      "require": "./dist/database.cjs"
    },
    "./cache": {
      "types": "./dist/cache.d.ts",
      "import": "./dist/cache.mjs",
      "require": "./dist/cache.cjs"
    },
    "./config": {
      "types": "./dist/config.d.ts",
      "import": "./dist/config.mjs",
      "require": "./dist/config.cjs"
    },
    "./package.json": "./package.json"
  },
  "main": "./dist/index.cjs",
  "module": "./dist/index.mjs",
  "types": "./dist/index.d.ts",
  "dependencies": {
    "@latticejs/core": "workspace:*"
  },
  "publishConfig": {
    "access": "public",
    "dependencies": {
      "@latticejs/core": "0.1.0"
    }
  }
}
```

Notes that are easy to get wrong and expensive to fix later:

- **No wildcard subpath.** There is no `"./*"` entry. The five keys above are the whole surface, so
  `src/internal/` is unreachable from user land — this is how [CANON §18](../CANON.md#18-naming-and-style-rules)
  is enforced mechanically rather than by review.
- **`types` first in every condition block.** TypeScript picks the first match; putting `import`
  first silently breaks `moduleResolution: "bundler"` consumers.
- **`main`/`module`/`types` at the root** are legacy fallbacks for tooling that predates `exports`.
  They point at the root entry only; subpaths are ESM/CJS-conditional or nothing.
- `@latticejs/core` is a **dependency**, not a peer, for the six lockstep packages — they release on
  one version so there is no range to negotiate. Adapters do the opposite: peer range on core.

`scripts/check-exports.ts` runs in CI and, for each package, `require()`s and `import()`s every
subpath from a scratch directory outside the workspace, and type-checks a file that imports each
one. A subpath that exists in `exports` but not in `dist` fails the build.

### 5.3 Same shape, other packages

| Package | Entries | Notes |
| --- | --- | --- |
| `core` | `index` | zero dependencies, `external: []` is empty by definition |
| `http` | `index`, `adapters/node-http` | adapter entry so users can name the default explicitly |
| `data` | `index`, `dto`, `database`, `cache`, `config` | §5.2 |
| `events` | `index` | workflow lands here in phase 3 as `./workflow` |
| `devtools` | `index` | |
| `cli` | `index` + `bin/lattice.js` | `"bin": { "lattice": "./bin/lattice.js" }`, ESM only |
| `latticejs` | `index` | re-export only; `dependencies` on all six at `workspace:*` |

`@latticejs/cli` ships **ESM only**. It is a binary, Node 20.11+ runs ESM natively, and dual-format
CLIs create a class of bug (two copies of the plugin registry) with no upside.

---

## 6. ESLint flat config and the boundary rule

```js
// eslint.config.js
import js from "@eslint/js"
import tseslint from "typescript-eslint"
import importX from "eslint-plugin-import-x"

/**
 * The dependency graph from CANON §2, in one place.
 * scripts/check-boundaries.ts imports this same table, so lint and CI cannot drift.
 */
export const ALLOWED = {
  core: [],
  data: ["core"],
  http: ["core", "data"],
  events: ["core", "data"],
  devtools: ["core"],
  cli: ["core", "devtools"],
  latticejs: ["core", "data", "http", "events", "devtools", "cli"],
}

const PKGS = Object.keys(ALLOWED)

/** For each package, forbid importing every sibling it is not allowed to import. */
const boundaryZones = PKGS.map((pkg) => ({
  target: `./packages/${pkg}/src`,
  from: PKGS.filter((other) => other !== pkg && !ALLOWED[pkg].includes(other))
    .map((other) => `./packages/${other}/src`),
  message: `@latticejs/${pkg} may import: ${ALLOWED[pkg].join(", ") || "(nothing internal)"}. See docs/plan/01-architecture.md §6.`,
}))

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/*.tsbuildinfo"] },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,

  {
    files: ["packages/**/*.ts", "adapters/**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    settings: {
      "import-x/resolver": { typescript: { project: ["packages/*/tsconfig.json"] } },
    },
    rules: {
      // --- dependency graph -------------------------------------------------
      "import-x/no-restricted-paths": ["error", {
        zones: [
          ...boundaryZones,
          // internal/ is private to its own package, always.
          ...PKGS.map((pkg) => ({
            target: "./packages",
            from: `./packages/${pkg}/src/internal`,
            except: [`./${pkg}/src`],
            message: `src/internal/ is private to @latticejs/${pkg} (CANON §18).`,
          })),
        ],
      }],
      "import-x/no-cycle": ["error", { maxDepth: 8, ignoreExternal: true }],
      "import-x/no-extraneous-dependencies": ["error", { devDependencies: ["**/test/**", "**/*.config.ts"] }],

      // --- CANON §4: no metadata reflection ---------------------------------
      "no-restricted-imports": ["error", {
        paths: [{ name: "reflect-metadata", message: "CANON §4: LatticeJS uses TC39 decorators with explicit @Inject tokens." }],
      }],

      // --- CANON §16: no `any` in public signatures -------------------------
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unnecessary-condition": "error",

      // --- CANON §18: file naming -------------------------------------------
      "import-x/no-default-export": "error",
    },
  },

  {
    // core has zero runtime dependencies; forbid importing anything non-builtin.
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "import-x/no-nodejs-modules": ["error", { allow: ["node:async_hooks", "node:crypto", "node:events", "node:path", "node:process", "node:util"] }],
    },
  },

  {
    files: ["**/*.config.ts", "**/vitest.workspace.ts", "eslint.config.js"],
    rules: { "import-x/no-default-export": "off" },
  },
)
```

The lint rule catches violations in the editor within a second. `scripts/check-boundaries.ts` is the
belt to that suspenders: it also inspects `package.json` dependency lists, `tsconfig` `references`,
adapter peer ranges, and the "cli must not statically import http/data/events" rule, none of which
ESLint can see. Both must pass.

---

## 7. CI pipeline

`.github/workflows/ci.yml` — six jobs. `setup` is a composite action that installs pnpm with a
frozen lockfile and restores the Turborepo cache.

```text
                 ┌──────────┐
                 │  setup   │  pnpm install --frozen-lockfile, turbo cache restore
                 └────┬─────┘
      ┌───────┬───────┼────────┬──────────┬───────────┐
      ▼       ▼       ▼        ▼          ▼           ▼
   ┌──────┐┌──────┐┌──────┐┌────────┐┌──────────┐┌──────────┐
   │ lint ││ type ││ test ││ build  ││ boundary ││   bench  │
   │      ││check ││      ││        ││          ││(main only│
   └──────┘└──────┘└───┬──┘└───┬────┘└──────────┘│ + labels)│
                       │       │                 └──────────┘
                       ▼       ▼
                  coverage  examples smoke
                   gates      + exports check
```

| Job | Command | Fails when | Budget |
| --- | --- | --- | --- |
| `lint` | `pnpm lint` + `prettier --check .` | any ESLint error, any format drift | 60 s |
| `typecheck` | `pnpm typecheck` (`tsc --build`) | any type error in src or test | 90 s |
| `test` | `pnpm test` on Node 20.11, 22, 24 (matrix) | any failure; coverage < 90% lines on `core`/`data`, < 80% elsewhere | 5 min |
| `build` | `pnpm build` then `pnpm exports`, then build all `examples/*` | any package fails to build; any subpath unresolvable; any example fails to boot | 3 min |
| `boundary` | `pnpm boundary` | any illegal import, missing tsconfig reference, non-empty `core` dependencies, adapter peer-range violation | 10 s |
| `bench` | `pnpm bench && tsx scripts/bench-compare.ts` | cold start ≥ 100 ms, HTTP overhead ≥ 15%, or any metric > 5% worse than `benchmarks/baselines/main.json` | 6 min |

Job details worth pinning down:

- **`test` matrix.** Node 20.11 is the floor from [CANON §15](../CANON.md#15-toolchain--fixed); 24.x
  is the dev version. A failure on the floor is a real failure, never a "just bump the engines field".
- **`build` smoke.** Each example is built and started with a 20 s timeout; `examples/rest-api` gets
  a `curl /health/ready` assertion. This is what catches an exports map that lints fine and breaks
  every consumer.
- **`bench` on PRs.** Runs only on `main` pushes and on PRs labelled `perf`, because a shared runner
  gives ±8% noise. The regression check compares medians of five runs and requires two consecutive
  failing runs before it blocks — a flaky perf gate gets disabled by the team within a month, which
  is worse than a slightly permissive one. Merges to `main` rewrite `benchmarks/baselines/main.json`
  through an automated commit.
- **PR template gate.** A `danger`-style step fails the PR when a file under `packages/*/src/**`
  that exports from `index.ts` changed and no `.changeset/*.md` was added — this is
  [CANON §16](../CANON.md#16-quality-bars-non-negotiable) rule 1, mechanized.

---

## 8. Release flow: Changesets with fixed versioning

### 8.1 `.changeset/config.json`

```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.0.0/schema.json",
  "changelog": ["@changesets/changelog-github", { "repo": "latticejs/lattice" }],
  "commit": false,
  "access": "public",
  "baseBranch": "main",
  "updateInternalDependencies": "patch",
  "fixed": [
    [
      "@latticejs/core",
      "@latticejs/data",
      "@latticejs/http",
      "@latticejs/events",
      "@latticejs/devtools",
      "@latticejs/cli",
      "latticejs"
    ]
  ],
  "linked": [],
  "ignore": ["@latticejs/example-*", "@latticejs/benchmarks"]
}
```

`fixed` (not `linked`) is the decision: **every one of the six plus the meta-package publishes on
every release with the same version number**, even when a package has no changes. This is
[CANON §15](../CANON.md#15-toolchain--fixed) — "the six core packages release in lockstep on one
version number". The cost is a handful of no-op publishes. The benefit is that
`@latticejs/core@1.4.0` and `@latticejs/http@1.4.0` are always compatible, so no user ever has to
read a compatibility matrix and no PR ever has to reason about internal semver ranges.

Adapters are **not** in the fixed group. `adapters/*` version independently and declare:

```jsonc
// adapters/postgres/package.json
"peerDependencies": { "@latticejs/data": ">=1.0.0 <2.0.0" },
"devDependencies": { "@latticejs/data": "workspace:*" }
```

### 8.2 The flow

```text
1. Author a change
      pnpm changeset
      → pick affected packages, pick patch|minor|major, write one user-facing sentence
      → commits .changeset/olive-pandas-clap.md alongside the code and the doc update

2. PR merges to main
      release.yml runs `changesets/action`
      → opens/updates the "Version Packages" PR:
          - bumps all 7 fixed packages to the same next version
          - rewrites each CHANGELOG.md from the changeset summaries
          - deletes the consumed .changeset/*.md
          - bumps `workspace:*` to the concrete version via publishConfig

3. Merge the Version Packages PR
      release.yml runs `turbo run build && changeset publish`
      → publishes all 7 to npm with provenance (`npm publish --provenance`)
      → pushes git tags v1.4.0 and per-package tags
      → creates the GitHub release from the aggregated changelog

4. Adapters
      same flow, separate changesets, independent versions, no lockstep
```

Rules:

- A `major` changeset on any of the six majors **all** of them. That is the point of `fixed`; do not
  fight it with a `linked` group later.
- Pre-releases use `changeset pre enter next` → versions become `1.4.0-next.0`, published on the
  `next` dist-tag.
- The changeset summary is user-facing copy. "Refactor container internals" is not acceptable;
  "Scope-widening errors now name the offending constructor parameter" is.

---

## 9. Naming and file conventions — checklist

Restated from [CANON §18](../CANON.md#18-naming-and-style-rules) as a per-PR checklist. Every item
here is either lint-enforced or review-enforced; the enforcement column says which.

- [ ] Public factory functions are `defineX()` — `defineService`, `defineController`, `defineModule`, `definePlugin`. *(review)*
- [ ] Decorators are `PascalCase`; the runtime helper each one wraps is `camelCase` (`@Injectable` → `registerProviderRecord`). *(review)*
- [ ] Types are `PascalCase`; graph nodes end in `Node`; edges end in `Edge`. *(review)*
- [ ] Files are `kebab-case.ts`. No `camelCase.ts`, no `PascalCase.ts`, no `index-2.ts`. *(lint: filename rule)*
- [ ] One primary export per file, and the filename matches it: `user-service.ts` exports `UserService`. *(review)*
- [ ] `index.ts` contains re-exports only — no declarations, no logic. *(review)*
- [ ] Internal-only code lives in `src/internal/` and appears in no `exports` key. *(lint: `no-restricted-paths` + `check-exports.ts`)*
- [ ] Error codes are `SCREAMING_SNAKE_CASE`, registered in `packages/core/src/errors/codes.ts`, and never changed once shipped. *(review + a test asserting the registry is append-only)*
- [ ] Framework-internal errors use `LatticeError` with a `LATTICE_` prefix; user-domain errors extend `AppError`. *(review)*
- [ ] A failable async operation either returns a typed result (`safeParse` style) **or** throws an `AppError` — never both for the same operation. *(review)*
- [ ] No `any` in a public type signature; use `unknown` plus a narrowing helper. *(lint: `no-explicit-any`)*
- [ ] No default exports outside config files. *(lint: `import-x/no-default-export`)*
- [ ] New public API ships with a changeset and a doc update **in the same PR**. *(CI: changeset gate)*
- [ ] New runtime dependency outside `core` is justified in the PR description; `core` stays at zero. *(CI: `boundary` job + review)*
- [ ] Every bug fix ships with a regression test. *(review)*

---

## 10. Implementation checklist

- [ ] Scaffold `packages/{core,http,data,events,devtools,cli,latticejs}` with the `src/` subfolders of §1
- [ ] `pnpm-workspace.yaml` with catalog and `nodeLinker: isolated`
- [ ] `turbo.json` with the six tasks of §3
- [ ] `tsconfig.base.json` + per-package `tsconfig.json` with `references` matching the dependency table
- [ ] Root solution `tsconfig.json`; verify `tsc --build` orders correctly from a clean tree
- [ ] `tsup.config.ts` per package; `packages/data` with the five entries of §5.1
- [ ] `packages/data/package.json` exports map exactly as §5.2, plus the same shape for the other six
- [ ] `eslint.config.js` with the generated `boundaryZones`, sharing `ALLOWED` with the CI script
- [ ] `scripts/check-boundaries.ts`, `scripts/check-exports.ts`, `scripts/bench-compare.ts`
- [ ] `.github/workflows/ci.yml` with the six jobs and their budgets
- [ ] `.github/workflows/release.yml` wired to `changesets/action` with npm provenance
- [ ] `.changeset/config.json` with the seven-package `fixed` group
- [ ] `benchmarks/baselines/main.json` seeded from the first green `main` run
- [ ] `.github/PULL_REQUEST_TEMPLATE.md` restating the §9 checklist
