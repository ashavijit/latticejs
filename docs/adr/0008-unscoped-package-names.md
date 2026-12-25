# ADR-0008: Unscoped Package Names (`latticejs-*`)

**Status:** Accepted · **Date:** 2026-12-26 · **Supersedes:** Scoped `latticejs-*` naming in [ADR-0001](0001-six-package-boundary.md) and [`CANON.md`](../CANON.md)

## Context

`CANON.md` §2 and ADR-0001 originally specified scoped npm package names under `latticejs-*` (`latticejs-core`, `latticejs-http`, etc.) plus the unscoped `latticejs` meta-package. Publishing under an npm `@scope` requires owning and administering the corresponding npm organization, whereas unscoped names `latticejs-*` are available directly on the public npm registry (`latticejs`, `latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-devtools`, `latticejs-cli`, and `latticejs-adapter-*`) and publish under a single maintainer token without org setup friction.

## Decision

All public packages and adapters publish under unscoped `latticejs-*` names starting with `v0.1.0`:

- `latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-devtools`, `latticejs-cli`, and `latticejs` (meta-package)
- `latticejs-adapter-bun`, `latticejs-adapter-express`, `latticejs-adapter-fastify`, `latticejs-adapter-kafka`, `latticejs-adapter-nats`, `latticejs-adapter-postgres`, `latticejs-adapter-redis`, `latticejs-adapter-sqs`

The six-package architectural boundary, dependency rules, dual-authoring parity, and Application Graph invariants in [ADR-0001](0001-six-package-boundary.md) remain unchanged.

## Consequences

- Zero npm org dependency: all 15 public packages publish cleanly via `NPM_TOKEN` under unscoped names.
- All imports, Biome `noRestrictedImports` boundary rules, TypeScript `paths`, Vitest aliases, CLI schematics, and documentation use `latticejs-*`.
