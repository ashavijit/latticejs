# Application Graph IR & Diagnostics

Every subsystem in LatticeJS reads one canonical data structure: the **Application Graph** (`ApplicationGraph`, `GRAPH_VERSION = 1`). Before instantiating a single controller or opening a socket, `buildGraph()` lowers modules, providers, HTTP/WS routes, domain events, saga workflows, queues, and edges into pure serializable JSON.

## Graph Schema (`ApplicationGraph`)

Defined in `packages/core/src/graph/nodes.ts`, an `ApplicationGraph` contains zero functions, class references, or live connections — meaning `parseGraph(serializeGraph(graph))` round-trips byte-identically:

```ts
export interface ApplicationGraph {
  readonly version: number
  readonly root: string
  readonly modules: readonly ModuleNode[]
  readonly providers: readonly ProviderNode[]
  readonly routes: readonly RouteNode[]
  readonly events: readonly EventNode[]
  readonly workflows: readonly WorkflowNode[]
  readonly queues: readonly QueueNode[]
  readonly dependencies: readonly DependencyEdge[]
}
```

### Node Identifier Format

Every element in the graph receives a deterministic, human-readable identifier:

- **Modules:** `module:<name>` (for example `module:orders`, `module:app`)
- **Providers & Controllers:** `provider:<module>/<tokenName>` (for example `provider:orders/OrdersService`)
- **Routes:** `route:<METHOD> <path>` (for example `route:POST /orders` or `route:WS /ws/orders`)
- **Events:** `event:<eventName>` (for example `event:OrderPlaced`)
- **Workflows:** `workflow:<workflowName>` (for example `workflow:order-fulfillment`)
- **Queues:** `queue:<queueName>` (for example `queue:send-receipt`)
- **Edges:** `<from> -> <to>` tagged with `EdgeKind` (`"provides" | "imports" | "handles" | "emits" | "consumes" | "triggers"`)

## Inspecting vs Booting (`Application.inspect`)

Call `Application.inspect(AppModule)` when you want to construct, validate, and query the full graph (including OpenAPI and AsyncAPI plugin contributions) without instantiating service constructors, running database pools, or binding ports:

```ts
import { Application } from "latticejs-core"
import { dependentsOf, diffGraphs, renderGraphMermaid, runDoctor } from "latticejs-devtools"
import { AppModule } from "./app.module.js"

const { graph, issues } = await Application.inspect(AppModule, { allowInvalid: true })

console.log(`Modules: ${graph.modules.length}, Providers: ${graph.providers.length}`)
console.log("Validation issues:", issues)

// Run advisory architecture rules
const findings = runDoctor(graph)
for (const finding of findings) {
  console.log(`[${finding.severity}] ${finding.rule} at ${finding.location}: ${finding.message}`)
}

// Compute transitive downstream impact of changing OrdersService
const affected = dependentsOf(graph, "provider:orders/OrdersService")
console.log("Downstream impact:", affected.map((node) => node.id))

// Export diagram for pull-request documentation
console.log(renderGraphMermaid(graph))
```

## Bootstrap Validation vs Advisory Doctor

LatticeJS separates **fatal structural validation** (core) from **advisory architecture review** (devtools):

### 1. Core Validator (`validateGraph` / `assertGraphValid`)

Runs automatically inside `Application.create()`. Errors throw `LatticeError` and block boot:

| Rule / Code | Condition | Fix Action |
| --- | --- | --- |
| `LATTICE_CIRCULAR_DEPENDENCY` | Provider A injects B which transitively injects A | Extract a shared module/service or invert the dependency via events |
| `LATTICE_UNRESOLVED_DEPENDENCY` | Required dependency token is missing from scope | Register provider in owning module or import the exporting module |
| `LATTICE_MODULE_BOUNDARY_VIOLATION` | Consumer injects a private unexported provider from another module | Add provider/token to the owning module's `exports` array |
| `LATTICE_SCOPE_WIDENING` | Narrower lifetime (`Request`/`Tenant`) injected into wider (`Singleton`) | Narrow the consumer scope or widen the dependency |
| `LATTICE_DUPLICATE_PROVIDER` | Two providers register the same token in one module | Rename or consolidate to one binding |

### 2. Devtools Doctor (`runDoctor`)

Non-blocking architecture checks running in CI (`lattice doctor`), flagging technical debt before modules tangle:

1. `unused-export` — Provider exported in `Module.exports` with zero external consumers.
2. `orphan-event` — Declared `event()` node has zero local `@OnEvent` subscribers (info advisory).
3. `uncontracted-route` — HTTP controller method lacks `@Contract()` DTO validation and schema docs (warning).
4. `deep-import-chain` — Module import chain exceeds depth threshold (`default: 6`).
5. `god-module` — Module registers more providers than healthy threshold (`default: 15`).
6. `missing-health-probe` — stateful infrastructure exists with no `OnHealthCheck` implementation.
7. Custom rules & threshold overrides via `runDoctor(graph, { thresholds: { godModuleProviders: 10, importChainDepth: 4 } })`.

## Structural Graph Diffs in CI (`diffGraphs`)

Standard git diffs show modified syntax lines, not architectural regressions. By comparing `dist/graph.json` from `main` against a feature branch (`lattice diff main.json pr.json`), reviewers immediately see:

- Newly exposed routes lacking DTO contracts
- New cross-module edges or unintended global exports
- Changed provider scopes or dropped workflow compensation steps

```ts
import { readFileSync } from "node:fs"
import { Application, parseGraph } from "latticejs-core"
import { diffGraphs } from "latticejs-devtools"
import { AppModule } from "./app.module.js"

const baseline = parseGraph(readFileSync("./baseline-graph.json", "utf8"))
const { graph: current } = await Application.inspect(AppModule)
const diff = diffGraphs(baseline, current)

console.log("Clean:", diff.clean)
console.log("Added nodes:", diff.added)
console.log("Removed nodes:", diff.removed)
for (const change of diff.changed) {
  console.log("Modified node:", change.id)
}
```

## Inspecting Tenant Variants & Impact Radius (`dependentsOf`)

Because `tenantProvider()` emits distinct `VariantMap` metadata inside `ProviderNode`, both `lattice graph` and `dependentsOf` reveal tenant-specific blast radius statically:

```ts
import { dependenciesOf, dependentsOf, moduleSurface } from "latticejs-devtools"

// 1. Everything inside module:billing (providers, routes, events, workflows, queues)
const billingIds = moduleSurface(graph, "module:billing")

// 2. Upstream providers that BillingService requires to run
const upstream = dependenciesOf(graph, "provider:billing/BillingService")

// 3. Downstream controllers & handlers affected if FeePolicy changes
const downstream = dependentsOf(graph, "provider:billing/FeePolicy")
console.log({ billingIds, upstream: upstream.map((p) => p.id), downstream: downstream.map((p) => p.id) })
```

### Canonical Graph Ordering & Checksum Determinism

`normalizeGraph(graph)` sorts all collections (`modules`, `providers`, `routes`, `events`, `workflows`, `queues`, `dependencies`) lexicographically by `id` before `serializeGraph(graph, 0)` hashes the string into `sha256:...`. As a result, reordering keys in `@Module({ ... })` arrays or swapping file import order across platforms never causes spurious CI diffs or broken `bootAot()` checksums. Use `Application.inspect(AppModule, { allowInvalid: true })` inside CLI tools when visualizing partial graphs before fixing wiring errors.

## Related Reading

- [Static AST, AOT Boot & Deployment](/docs/guides/aot-and-production-deployment) — Generate `graph.json` and `aot.manifest.json` without executing code.
- [API Reference: `latticejs-devtools`](/docs/packages/devtools) — Complete signatures for `runDoctor`, `diffGraphs`, `dependentsOf`, and `renderDevtoolsHtml`.
- [API Reference: `latticejs-cli`](/docs/packages/cli) — Inspect graphs visually via `lattice graph` and `lattice ui`.
