# Application Graph IR

Every subsystem in LatticeJS reads and writes a single canonical intermediate representation: the **Application Graph**. Instead of scattering metadata across runtime `Reflect` globals, every decorator and functional definition compiles into a serializable, deterministic JSON graph.

**Package:** `latticejs-core` · **Spec:** [ADR-0003](../adr/0003-application-graph-as-ir.md)

---

## 1. Anatomy of an Application Graph

Calling `await Application.inspect(AppModule)` or running static AST analysis builds a frozen `ApplicationGraph` containing deterministic collections:

| Node Collection | Stable ID Pattern | Key Properties |
| --- | --- | --- |
| `modules` | `module:<name>` | `imports`, `exports`, visibility flags, internal status |
| `providers` | `provider:<module>/<token>` | `scope`, dependencies, tenant variants |
| `routes` | `route:<METHOD> <path>` | HTTP method, radix path, controller, `@Contract()` DTO refs, WebSocket flags |
| `events` | `event:<name>` | Payload DTO schema ref, emitters, consumers |
| `workflows` | `workflow:<name>` | Step ordering, compensation flags, triggers |
| `queues` | `queue:<name>` | Worker concurrency, retry policy, DLQ bindings |

Edges connect nodes explicitly (`imports`, `exports`, `depends_on`, `handles`, `emits`, `consumes`, `processes`) so structural queries never inspect prototype chains or execute user constructors.

---

## 2. Side-Effect-Free Inspection in Code and CI

`Application.inspect(RootModule)` collects metadata and runs the eight graph validators without instantiating singletons, opening database pools, or binding network sockets:

```ts
import { Application, parseGraph, serializeGraph } from "latticejs-core"
import { diffGraphs, runDoctor } from "latticejs-devtools"
import { AppModule } from "./app.module.js"

const { graph, diagnostics } = await Application.inspect(AppModule)
const jsonSnapshot = serializeGraph(graph)

// Later in CI against a baseline checked into git:
const baseline = parseGraph(previousBaselineJson)
const diff = diffGraphs(baseline, graph)
const findings = runDoctor(graph)
```

---

## 3. Deterministic Snapshots (`app.config.metadata.json`)

Running `lattice build` writes `dist/graph.json` alongside a root `app.config.metadata.json` (`JSONC` with an auto-generated warning header). Collections are lexicographically sorted by stable node ID so git pull requests highlight real architectural changes rather than map iteration noise.
