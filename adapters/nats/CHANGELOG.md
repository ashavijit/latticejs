# @latticejs/adapter-nats

## 2.0.0

### Minor Changes

- a5b173d: Phase 4 graph tooling, adapters, ORM recipes, and full reference examples:

  - `@latticejs/devtools`: Full Mermaid/DOT graph rendering (`renderGraphMermaid`, `renderGraphDot`), self-contained HTML and live Devtools UI (`renderDevtoolsHtml`, `createDevtoolsHandler`), static TypeScript AST analyzer (`analyzeProject`, `reconcileGraphs`, `buildArtifacts`).
  - `@latticejs/core`: AOT runtime manifest verification and bootstrap (`bootAot`, `verifyAotManifest`, `computeGraphChecksum`, `LATTICE_AOT_STALE_ARTIFACT`).
  - `@latticejs/events` & `@latticejs/http`: AsyncAPI 3.0.0 generation (`buildAsyncApiDocument`, `asyncApiDocument`) covering events, queues, and WebSocket endpoints.
  - `@latticejs/cli`: `lattice asyncapi`, `lattice ui`, `lattice graph --format=html`, `lattice dev --ui`, and `lattice build --static` emitting `aot.manifest.json`.
  - Adapters: `@latticejs/adapter-bun`, `@latticejs/adapter-express`, `@latticejs/adapter-kafka`, `@latticejs/adapter-sqs`, and NATS JetStream (`JetStreamClient`, `JetStreamEventBridge`) in `@latticejs/adapter-nats`.
  - Reference apps & ORM integrations under `examples/{rest-api,saas,event-driven,orm-integrations}`.

### Patch Changes

- Updated dependencies [a5b173d]
  - @latticejs/events@0.3.0

## 1.0.0

### Patch Changes

- Updated dependencies [66e14ac]
- Updated dependencies [ef16148]
  - @latticejs/events@0.2.0
