# Static AST Analysis, AOT Boot & Production Operations

CI pipelines often lack live database URLs, Redis credentials, or secret API keys required to execute constructors at build time. LatticeJS solves this cleanly with `analyzeProject()` static TypeScript AST extraction, deterministic `aot.manifest.json` artifacts, fast checksum-verified `bootAot()`, and production health/drain primitives.

## Static AST Analysis (`lattice build --static`)

When you run `lattice build --static` (or invoke `analyzeProject()` from `latticejs-devtools`), LatticeJS parses your TypeScript files with the compiler AST API **without importing or executing application modules**:

- Discovers `@Module`, `@Controller`, `@Injectable`, `defineModule`, `defineService`, `routes()`, `event()`, `defineWorkflow()`, and `defineQueue()` statically.
- Resolves source locations (`SourceLocation`: file, line, column) and flags static diagnostics (`StaticDiagnostic`) if syntax errors or unanalyzable dynamic expressions occur.
- Writes identical build artifacts into `dist/`:
  - `dist/graph.json`
  - `dist/routes.json`
  - `dist/providers.json`
  - `dist/schemas.json`
  - `dist/aot.manifest.json`

```bash
# In CI — zero DB/Redis credentials or env secrets required
npx lattice build --static
npx lattice doctor --static dist/graph.json
```

Compare a static AST graph against a runtime `Application.inspect()` graph cleanly using `reconcileGraphs(staticGraph, runtimeGraph)` when verifying dynamically constructed modules (`forRoot` factory options).

## Ahead-of-Time Checksum Boot (`bootAot`)

`dist/aot.manifest.json` captures the canonical `sha256` checksum of `ApplicationGraph` alongside the precomputed topological initialization order (`manifest.order`):

```json
{
  "schemaVersion": 1,
  "checksum": "sha256:64064339cf0...",
  "root": "module:app",
  "order": [
    "provider:orders/OrdersService",
    "provider:orders/OrderProjectionHandlers",
    "provider:orders/OrdersController"
  ],
  "providers": { }
}
```

Use `bootAot()` in production containers so deployed pods assert that compiled JS matches the exact audited `aot.manifest.json` before binding ports:

```ts
import { readFileSync } from "node:fs"
import { type AotManifest, bootAot } from "latticejs-core"
import { AppModule } from "./app.module.js"

const manifest = JSON.parse(readFileSync("./dist/aot.manifest.json", "utf8")) as AotManifest

const app = await bootAot(AppModule, manifest, {
  name: "orders-service",
  verifyChecksum: true, // Throws LATTICE_AOT_STALE_ARTIFACT if manifest drifted from source
})

await app.listen(Number(process.env["PORT"] ?? 3000))
```

If an operator hot-patches code without rebuilding `dist/aot.manifest.json`, `verifyAotManifest()` aborts boot loudly with `LATTICE_AOT_STALE_ARTIFACT` and closes any open scopes cleanly.

## Production Health Probes & Zero-Downtime Rolling Deploys

Every `HttpModule.forRoot()` deployment mounts three probes automatically (configurable or toggleable via `health`):

| Endpoint | Semantics | Behavior During Shutdown |
| --- | --- | --- |
| `GET /health` | Combined health summary aggregating all `OnHealthCheck` providers | `200` if all checks true, `503` otherwise |
| `GET /health/live` | Process event-loop liveness check for Kubernetes `livenessProbe` | Remains `200` while process is alive |
| `GET /health/ready` | Traffic readiness gate for load balancers & `readinessProbe` | Immediately flips to **`503`** on `beforeApplicationShutdown` |

### Configuring Graceful Shutdown Drain (`shutdownGraceMs`)

```ts
HttpModule.forRoot({
  port: Number(process.env["PORT"] ?? 3000),
  shutdownGraceMs: 15_000, // Wait up to 15s for active HTTP/WS work before force-closing sockets
})
```

Paired with `Application.create(AppModule, { shutdownHooks: true })` (on by default in production), `SIGINT`/`SIGTERM` triggers:
1. Readiness flips to `503` immediately so ingress stops sending new connections.
2. In-flight requests drain up to `shutdownGraceMs`.
3. Databases, caches, outboxes, and job queues close cleanly in reverse topological order.

## Inspecting Impact & Graph Diffs in CI

Integrate architectural regression gates directly into pull requests:

```bash
# 1. Fail build on doctor warnings
npx lattice doctor --strict

# 2. Diff PR shape against main's archived dist/graph.json
npx lattice diff main-dist/graph.json dist/graph.json

# 3. Calculate transitive blast radius when refactoring a provider
npx lattice impact provider:orders/OrdersService
```

## Production Container Dockerfile & CI Workflow Pattern

Here is a minimal multi-stage production container build running `lattice build --static` during image creation and verifying checksum integrity at startup via `bootAot()`:

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY tsconfig.json lattice.config.ts ./
COPY src ./src
RUN npx tsc -p tsconfig.json && npx lattice build --static --no-metadata

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/main.js"]
```

### Static vs Runtime Reconciliation (`reconcileGraphs`)

When an application mixes statically declared `@Module` classes alongside complex programmatic `forRoot()` options computed from JSON files at boot, run `reconcileGraphs(staticGraph, runtimeGraph)` inside an integration test to catch divergence early:

```ts
import { Application } from "latticejs-core"
import { analyzeProject, reconcileGraphs } from "latticejs-devtools"
import { AppModule } from "../src/app.module.js"

const { graph: staticGraph } = analyzeProject({ root: process.cwd() })
const { graph: runtimeGraph } = await Application.inspect(AppModule)
const report = reconcileGraphs(staticGraph, runtimeGraph)

console.log("Matched nodes:", report.matched.length)
console.log("Dynamic runtime-only nodes:", report.onlyRuntime)
```

Notice `onlyRuntime` typically lists `forRoot()` internal modules (`module:database`, `module:http`) unless `includeInternal` filtering is applied, while every user service, controller, DTO contract, and event matches statically with zero drift.

### Kubernetes Liveness, Readiness & PreStop Tuning

Pair Lattice's built-in probes with conservative rolling-update settings so active HTTP/SSE requests finish without `502 Bad Gateway` flaps:

```yaml
readinessProbe:
  httpGet: { path: /health/ready, port: 3000 }
  periodSeconds: 5
livenessProbe:
  httpGet: { path: /health/live, port: 3000 }
  periodSeconds: 10
```

Because `beforeApplicationShutdown` marks `/health/ready` as `503` immediately while `HttpTransport` waits `shutdownGraceMs`, kube-proxy drains endpoints safely before the process exits.

## Tag-Based Releases (JSR & npm)

LatticeJS separates version-bump PRs from registry publishing:

1. **Changesets PR (`.github/workflows/release.yml`):** On pushes to `main`, `changesets/action` opens or updates a Version Packages PR and syncs per-package changelogs.
2. **Push a `v*` tag to publish** (for example, `git tag v0.1.1 && git push origin v0.1.1`):
   - **JSR (`.github/workflows/publish-jsr.yml`):** Uses GitHub Actions OIDC (`id-token: write`, no secrets) to run `pnpm jsr:publish`. The helper script `scripts/publish-jsr.mjs` reads `packages/latticejs/package.json`'s `version`, skips publishing if that version already exists on JSR, stages `packages/{core,data,http}/src` into the gitignored `.jsr-dist/` directory (rewriting `latticejs-*` and relative `.js` imports to `.ts`), and publishes `@latticejs/latticejs` with exports `.`, `./core`, `./data`, and `./http`. Also supports manual `workflow_dispatch` with a `dry_run` input.
   - **npm (`.github/workflows/publish.yml`):** Runs `pnpm verify`, `pnpm build`, and publishes `packages/*` and `adapters/*` to npm using the `NPM_TOKEN` repository secret.

Local verification commands:

```bash
pnpm jsr:dry-run   # Stage .jsr-dist/ and validate @latticejs/latticejs without publishing
pnpm jsr:publish   # Stage .jsr-dist/ and publish (uses --allow-slow-types until explicit types are added)
```

## Related Reading

- [Application Graph IR & Diagnostics](/docs/concepts/application-graph) — How `ApplicationGraph` checksums and node IDs work.
- [API Reference: `latticejs-devtools`](/docs/packages/devtools) — `analyzeProject`, `buildArtifacts`, `reconcileGraphs`, and UI handlers.
- [API Reference: `latticejs-cli`](/docs/packages/cli) — Flags for `build --static`, `ui`, `diff`, `impact`, and `doctor`.
