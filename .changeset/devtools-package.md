---
"@latticejs/devtools": minor
---

First release of `@latticejs/devtools` — architecture tooling over the Application Graph,
depending on core only and operating purely on the serializable graph. `runDoctor` ships
seven advisory rules (god-module, deep-import-chain, orphan-event, workerless-queue,
uncontracted-route, variant-without-fallback, unused-export) with configurable thresholds;
`diffGraphs` structurally diffs two graphs by stable node id for shape review in CI;
`dependentsOf`/`dependenciesOf`/`moduleSurface` answer blast-radius questions.
