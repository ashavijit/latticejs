# Static AST Analysis and AOT Boot

Inspect applications safely in CI without importing runtime side effects, emit deterministic build artifacts, and boot straight from an AOT manifest in production.

**Packages:** `latticejs-devtools`, `latticejs-core`, `latticejs-cli`

---

## Zero-side-effect AST analysis (`--static`)

Standard `lattice build` calls `Application.inspect()`, whereas `lattice build --static` invokes `analyzeProject()` inside `latticejs-devtools`:

- Parses TypeScript ASTs directly without importing application modules or touching `.env`, DB pools, or network sockets.
- Extracts modules, providers, scopes, routes, events, workflows, queues, and exact file/line source locations.
- Uses `reconcileGraphs(staticGraph, runtimeGraph)` when both graphs are available to flag structural divergence.

---

## AOT artifacts & `bootAot`

`buildArtifacts(graph)` emits deterministic, checksummed JSON artifacts into `dist/`:

- `dist/graph.json`, `dist/routes.json`, `dist/providers.json`, `dist/schemas.json`, `dist/aot.manifest.json`
- Root `app.config.metadata.json` (`// AUTO generated dont edit` banner)
- Starting with `LATTICE_AOT_MANIFEST=dist/aot.manifest.json` lets `lattice start` / `bootAot` bypass repeated graph discovery in production.
