# Application Graph IR

Every subsystem in LatticeJS reads and writes a single intermediate representation: the **Application Graph**.

**Package:** `latticejs-core` · **Spec:** [ADR-0003](../adr/0003-application-graph-as-ir.md)

---

## What is in the graph

Calling `await Application.inspect(AppModule)` or running static AST analysis builds an immutable JSON graph containing:

- **`modules`**: Every module, its `imports`, `exports`, and visibility boundary.
- **`providers`**: Deterministic node IDs (`provider:app/UserService`), DI scope, and per-tenant overrides.
- **`routes`**: HTTP method, path, controller binding, middleware stages, and attached DTO contracts + WebSocket sockets.
- **`events`**, **`workflows`**, **`queues`**: Consumers, publishers, step compensations, and workers.
- **`edges`**: `imports`, `exports`, `depends_on`, `handles`, `emits`, `consumes`, and `processes`.

---

## Inspection without side effects

`Application.inspect()` executes metadata collection and graph construction without instantiating singleton classes or running lifecycle hooks (`onModuleInit`, database pool connect, socket listen):

```ts
import { Application, serializeGraph } from "latticejs-core"
import { AppModule } from "./app.module.js"

const { graph, diagnostics } = await Application.inspect(AppModule)
const json = serializeGraph(graph)
```

---

## Portable serialization and diffing

- `serializeGraph(graph)` produces deterministically ordered JSON safe for git snapshots (`app.config.metadata.json`, `dist/graph.json`).
- `parseGraph(raw)` validates and hydrates any serialized graph back into memory so `lattice doctor`, `lattice diff`, `lattice impact`, `lattice openapi`, and `lattice asyncapi` run offline in CI.
