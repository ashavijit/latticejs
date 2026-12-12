# @latticejs/devtools

## 0.2.0

### Minor Changes

- accf415: First release of `@latticejs/devtools` — architecture tooling over the Application Graph,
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
  - @latticejs/core@0.2.0
