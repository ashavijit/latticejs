# Static AST Analysis and AOT Boot

Inspect modular applications safely in CI without importing side effects, emit deterministic build manifests, and boot production containers directly from checksum-verified AOT metadata.

**Packages:** `latticejs-devtools` (`analyzeProject`, `reconcileGraphs`, `buildArtifacts`), `latticejs-core` (`bootAot`), `latticejs-cli` (`lattice build --static`, `lattice start`)

---

## 1. Zero-Side-Effect AST Analysis (`--static`)

Running `lattice build` normally inspects applications through `Application.inspect()`, which loads modules without constructing singletons. When strict CI security gates forbid importing application entrypoints altogether (for instance when runtime `.env` secrets are absent), pass `--static`:

```bash
lattice build --static --outDir dist
```

Under the hood, `latticejs-devtools` calls `analyzeProject({ root })`:
1. Traverses TypeScript source files statically at the AST level — **zero user code runs**.
2. Extracts modules, imports, exports, providers, DI scopes, controllers, HTTP routes, DTO contracts, events, workflows, and queues along with exact `file:line` coordinates.
3. Optional verification: `reconcileGraphs(staticGraph, runtimeGraph)` diffs static AST discoveries against runtime inspection results so teams can catch dynamic wiring mismatches early.

---

## 2. Checksummed Artifacts & Production `bootAot()`

`buildArtifacts(graph)` emits deterministic, sorted JSON artifacts plus a SHA-256 integrity manifest:

```text
dist/
├── graph.json           # Full Application Graph IR
├── routes.json          # Compiled route & contract index
├── providers.json       # Token, module & scope map
├── schemas.json         # Extracted JSON Schema 2020-12 definitions
└── aot.manifest.json    # Checksummed boot manifest
```

Plus root `app.config.metadata.json` (`// AUTO generated dont edit` banner) parsed safely via `parseJsonc`.

Setting `LATTICE_AOT_MANIFEST=dist/aot.manifest.json` (or running `lattice start`) activates `bootAot()` inside `latticejs-core`, verifying manifest checksums before hydrating application startup cleanly.
