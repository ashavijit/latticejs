# @latticejs/devtools

Architecture tooling over the Application Graph: advisory doctor rules, structural graph
diffing, and query helpers. Everything works on the plain graph JSON — a live
`Application.inspect()` result, a serialized graph from another build, or one committed to
a PR — with identical results.

**Status:** Implemented · **Last updated:** 2026-08-24

**The constraint (CANON §2):** `devtools → core` only. It never imports `http`, `data` or
`events`, and never inspects live objects — the serializable graph is the entire input.

## Doctor — architecture review, not bootstrap validation

Core's validator blocks bootstrap on wiring *errors* (cycles, unresolved tokens, scope
widening). `runDoctor` flags *quality drift* — advisory findings that merit a look, not a
crash:

| Rule | Severity | Fires when |
| --- | --- | --- |
| `god-module` | warning | A module holds more providers than the threshold (default 15) |
| `deep-import-chain` | info | An import chain runs deeper than the threshold (default 6) |
| `orphan-event` | info | An event has no consumers in this application |
| `workerless-queue` | info | A queue has no workers in this process |
| `uncontracted-route` | warning | A route declares no contracts at all |
| `variant-without-fallback` | warning | Per-tenant variants exist but no default implementation |
| `unused-export` | info | A module exports a provider nothing imports |

```ts
import { runDoctor } from "@latticejs/devtools"

const { graph } = await Application.inspect(AppModule)
const findings = runDoctor(graph, {
  rules: ["god-module", "uncontracted-route"],      // default: all — see doctorRules()
  thresholds: { godModuleProviders: 20 },
})
```

## Graph diff — what did this PR do to the app's shape?

```ts
import { diffGraphs } from "@latticejs/devtools"
import { parseGraph } from "@latticejs/core"

const diff = diffGraphs(parseGraph(baselineJson), currentGraph)
// { added: ["route:POST /orders"], removed: [], changed: [{ id: "module:billing", ... }], clean: false }
```

Compares every collection — modules, providers, routes, events, workflows, queues,
dependency edges — by stable node id. The intended use is CI: check the graph in, diff on
every PR, and the review sees new endpoints, dropped providers and widened exports even
when the file diff hides them.

## Queries

```ts
dependentsOf(graph, "provider:billing/InvoiceService")   // transitive blast radius of a change
dependenciesOf(graph, "provider:api/CheckoutController") // everything it is built from
moduleSurface(graph, "module:billing")                   // every node the module owns
```

## Visualization, Devtools UI & Static Analysis

- **Full graph rendering**: `renderGraphMermaid(graph)` and `renderGraphDot(graph)` emit modules, providers (with scopes and tenant variants), routes (HTTP + WS), events, workflows, queues, and all edge kinds.
- **Interactive UI**: `renderDevtoolsHtml(graph)` generates a self-contained single-file explorer (`lattice graph --format=html`), and `createDevtoolsHandler({ getGraph, getState })` serves it alongside `/__lattice/api/{graph,doctor,state,mermaid,dot}` (`lattice ui`, `lattice dev --ui`).
- **Static AST analysis & AOT artifacts**: `analyzeProject({ root })` extracts modules, providers, routes, events, workflows, queues, and source locations straight from TypeScript ASTs with zero side effects; `reconcileGraphs(staticGraph, runtimeGraph)` diffs static vs runtime origins; `buildArtifacts(graph)` produces checksummed `graph.json`, `routes.json`, `providers.json`, `schemas.json`, and `aot.manifest.json`.
