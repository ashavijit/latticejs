# latticejs-devtools

## 0.1.1

### Patch Changes

- Updated dependencies
  - latticejs-core@0.1.1

## 0.3.0

### Minor Changes

- a5b173d: Phase 4 graph tooling, adapters, ORM recipes, and full reference examples:

  - `latticejs-devtools`: Full Mermaid/DOT graph rendering (`renderGraphMermaid`, `renderGraphDot`), self-contained HTML and live Devtools UI (`renderDevtoolsHtml`, `createDevtoolsHandler`), static TypeScript AST analyzer (`analyzeProject`, `reconcileGraphs`, `buildArtifacts`).
  - `latticejs-core`: AOT runtime manifest verification and bootstrap (`bootAot`, `verifyAotManifest`, `computeGraphChecksum`, `LATTICE_AOT_STALE_ARTIFACT`).
  - `latticejs-events` & `latticejs-http`: AsyncAPI 3.0.0 generation (`buildAsyncApiDocument`, `asyncApiDocument`) covering events, queues, and WebSocket endpoints.
  - `latticejs-cli`: `lattice asyncapi`, `lattice ui`, `lattice graph --format=html`, `lattice dev --ui`, and `lattice build --static` emitting `aot.manifest.json`.
  - Adapters: `latticejs-adapter-bun`, `latticejs-adapter-express`, `latticejs-adapter-kafka`, `latticejs-adapter-sqs`, and NATS JetStream (`JetStreamClient`, `JetStreamEventBridge`) in `latticejs-adapter-nats`.
  - Reference apps & ORM integrations under `examples/{rest-api,saas,event-driven,orm-integrations}`.

### Patch Changes

- Updated dependencies [a5b173d]
  - latticejs-core@0.3.0

## 0.2.0

### Minor Changes

- accf415: First release of `latticejs-devtools` — architecture tooling over the Application Graph,
  depending on core only and operating purely on the serializable graph. `runDoctor` ships
  seven advisory rules (god-module, deep-import-chain, orphan-event, workerless-queue,
  uncontracted-route, variant-without-fallback, unused-export) with configurable thresholds;
  `diffGraphs` structurally diffs two graphs by stable node id for shape review in CI;
  `dependentsOf`/`dependenciesOf`/`moduleSurface` answer blast-radius questions.

### Patch Changes

- Updated dependencies [b15f5b6]
- Updated dependencies [202a216]
- Updated dependencies [66e14ac]
- Updated dependencies [ef16148]
  - latticejs-core@0.2.0
