# API Reference: `latticejs-devtools`

`latticejs-devtools` turns any `ApplicationGraph` — whether extracted live via `Application.inspect()` or parsed statically from TypeScript ASTs via `analyzeProject()` — into diagnostics, structural PR diffs, transitive impact queries, Mermaid/DOT diagrams, and an interactive standalone web explorer UI.

```bash
npm install -D latticejs-devtools
```

---

## Static TypeScript Analyzer & AOT Artifacts (`analysis.ts`)

### `analyzeProject(options: StaticAnalysisOptions): StaticAnalysisResult`

Parses `.ts` files under `root` (`sourceDir` defaults to `"src"`) using the TypeScript compiler API without executing module code or constructors.

- **Returns (`StaticAnalysisResult`):**
  - `graph: ApplicationGraph` — Synthesized graph IR.
  - `sourceMap: Readonly<Record<string, SourceLocation>>` — File, line, and column map per node ID.
  - `diagnostics: readonly StaticDiagnostic[]` — Non-fatal static warnings (e.g. dynamically computed imports).

### `buildArtifacts(graph: ApplicationGraph): BuildArtifacts`

Derives deterministic AOT build artifacts (`checksum`, `graphJson`, `routesJson`, `providersJson`, `schemasJson`, `aotManifestJson`) sorted canonically so identical code always produces identical SHA-256 checksums (`computeGraphChecksum`).

### `reconcileGraphs(staticGraph, runtimeGraph): GraphReconciliation`

Compares AST-inferred graph nodes against `Application.inspect()` runtime nodes, returning `{ entries, onlyStatic, onlyRuntime, matched }` to flag dynamic `forRoot()` runtime providers that static analysis cannot evaluate literally.

---

## Architecture Quality Review (`runDoctor`, `doctorRules`)

### `runDoctor(graph: ApplicationGraph, options?: DoctorOptions): DoctorFinding[]`

Evaluates advisory architecture rules over any normalized `ApplicationGraph`:

```ts
import { Application } from "latticejs-core"
import { doctorRules, runDoctor } from "latticejs-devtools"
import { AppModule } from "./app.module.js"

const { graph } = await Application.inspect(AppModule)
const findings = runDoctor(graph, {
  thresholds: { godModuleProviders: 12, importChainDepth: 5 },
})

for (const f of findings) {
  console.log(`[${f.severity}] ${f.rule} (${f.location}): ${f.message}\n  Fix: ${f.fix}`)
}
console.log("Available rules:", doctorRules())
```

Built-in rules returned by `doctorRules()` cover `uncontracted-route`, `unused-export`, `orphan-event`, `god-module`, `deep-import-chain`, `missing-health-probe`, and singleton bloat checks. Throw guard: passing an unknown rule name in `options.rules` throws explicitly listing valid rules.

---

## Structural Diff & Impact Queries (`diff.ts`, `query.ts`)

### `diffGraphs(before: ApplicationGraph, after: ApplicationGraph): GraphDiff`

Computes added, removed, and mutated nodes across all 7 collections (`modules`, `providers`, `routes`, `events`, `workflows`, `queues`, `dependencies`):

```ts
import { parseGraph } from "latticejs-core"
import { diffGraphs } from "latticejs-devtools"

const diff = diffGraphs(parseGraph(mainJson), parseGraph(prJson))
if (!diff.clean) {
  console.log("Added:", diff.added)
  console.log("Removed:", diff.removed)
  console.log("Changed:", diff.changed.map((c) => c.id))
}
```

### Graph Impact Queries

- `dependentsOf(graph, nodeId): readonly ProviderNode[]` — Transitive blast radius (every provider downstream affected by changing `nodeId`).
- `dependenciesOf(graph, nodeId): readonly ProviderNode[]` — Every upstream provider `nodeId` depends on.
- `moduleSurface(graph, moduleId): readonly string[]` — Sorted IDs of every provider, route, event, workflow, and queue owned by `moduleId`.

---

## Diagram Rendering & Interactive Web UI (`render.ts`, `ui.ts`)

- **`renderGraphMermaid(graph, options?: RenderGraphOptions): string`**
  Generates a full `graph TD` Mermaid flowchart including module subgraphs, scopes, `@tenant` variant branches, HTTP/WS routes, events, saga workflows, queues, and edge kinds (`provides`, `handles`, `emits`, `consumes`, `triggers`).
- **`renderGraphDot(graph, options?: RenderGraphOptions): string`**
  Generates Graphviz `digraph application` with module clusters (`cluster_module_*`).
- **`filterGraphForDisplay(graph, includeInternal?)`** — Hides framework-internal nodes unless `includeInternal: true`.
- **`renderDevtoolsHtml(graph, options?: DevtoolsUiOptions): string`**
  Emits a self-contained single-file HTML explorer (works offline from `file://` or `lattice graph --format=html`) with interactive SVG topology canvas, scope filter chips, inspector blast-radius drawer, HTTP/WS/DTO contract browser, saga step cards, Doctor diagnostics table, and Mermaid/DOT/JSON export.
- **`createDevtoolsHandler(options: DevtoolsServerOptions)`**
  Mounts the live SPA at `/` & `basePath` (`/__lattice`) plus JSON/text API routes (`/__lattice/api/graph`, `/__lattice/api/doctor`, `/__lattice/api/mermaid`, `/__lattice/api/dot`, `/__lattice/api/state`).

---

## Embedding Devtools Into Existing Applications

Instead of running a separate CLI port, you can mount `createDevtoolsHandler()` directly onto a development HTTP server or administrative admin port to expose live telemetry (`health`, `outbox`, `DLQ` counts, process memory):

```ts
import { createServer } from "node:http"
import { Application } from "latticejs-core"
import { createDevtoolsHandler } from "latticejs-devtools"
import { EVENT_BUS, type EventBus } from "latticejs-events"
import { AppModule } from "./app.module.js"

const app = await Application.create(AppModule)
const bus = await app.resolve(EVENT_BUS)

const handler = createDevtoolsHandler({
  title: "Orders Admin Devtools",
  basePath: "/__lattice",
  getGraph: () => app.graph,
  getState: () => ({
    uptimeSec: Math.round(process.uptime()),
    eventBusStats: bus.stats(),
    deadLetters: bus.deadLetters().length,
  }),
})

createServer((req, res) => void handler(req, res)).listen(4100, "127.0.0.1")
```

### All 7 Built-In `runDoctor()` Rules Explained

1. `uncontracted-route` (`warning`) — HTTP route lacks DTO contracts (`params`/`query`/`body`/`response`).
2. `unused-export` (`info`) — Token exported by a module without external consumers.
3. `orphan-event` (`info`) — Domain event declared without any in-process `@OnEvent` subscriber (advisory; safe when emitted only for external broker bridges/outbox).
4. `god-module` (`warning`) — Module exceeds `godModuleProviders` threshold (`default: 15`).
5. `deep-import-chain` (`warning`) — Transitive module `imports` depth exceeds `importChainDepth` (`default: 6`).
6. `missing-health-probe` (`info`) — External infrastructure registered without `OnHealthCheck`.
7. `large-handler-fanout` (`info`) — Provider accumulates excessive direct dependencies or blast radius, signaling candidate domain split.

Run `doctorRules()` anytime to assert expected rule IDs inside CI lint scripts, or filter `runDoctor(graph, { rules: ["uncontracted-route", "god-module"] })` to gate specific rules cleanly.

## Related Reading

- [Application Graph IR & Diagnostics](/docs/concepts/application-graph) — Complete breakdown of Graph IR design.
- [Static AST, AOT Boot & Deployment](/docs/guides/aot-and-production-deployment) — CI automation using `analyzeProject` and `diffGraphs`.
- [API Reference: `latticejs-cli`](/docs/packages/cli) — Terminal flags wrapping these exports (`lattice doctor`, `lattice ui`, `lattice diff`).
