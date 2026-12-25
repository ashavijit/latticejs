# ADR-0008: Unscoped `latticejs-*` Package Names

**Status:** Accepted · **Date:** 2026-12-26 · **Applies to:** `v0.1.0`+ releases

---

## Context

Earlier pre-release drafts used scoped package names under the `@latticejs/*` npm organization (`@latticejs/core`, `@latticejs/http`, etc.). Preparing the initial public release on npm without coupling publishing to a paid or separate npm organization scope required clean, collision-free, unscoped names starting at `0.1.0`.

---

## Decision

All canonical packages, the convenience umbrella package, and all official infrastructure adapters publish under **unscoped `latticejs` / `latticejs-*` package identifiers** starting at version `0.1.0`, triggered via tag pushes (`v*`) in `.github/workflows/publish.yml`.

### Complete Name Mapping

| Previous Scoped Name | Unscoped Published Name (`0.1.0`) | Role |
| --- | --- | --- |
| `@latticejs/core` | `latticejs-core` | Core runtime, DI, Application Graph IR |
| `@latticejs/http` | `latticejs-http` | HTTP pipeline, radix router, OpenAPI, WS |
| `@latticejs/data` | `latticejs-data` | DTOs, cache, transactions |
| `@latticejs/events` | `latticejs-events` | Events, Outbox, Workflows, JobQueues |
| `@latticejs/cli` | `latticejs-cli` | CLI binary (`lattice`) + Devtools UI |
| `@latticejs/devtools` | `latticejs-devtools` | Graph diff, doctor, Mermaid/DOT, AST |
| `latticejs` | `latticejs` | Umbrella re-exporting `core`, `http`, `data` |
| `@latticejs/adapter-*` | `latticejs-adapter-{bun,express,fastify,postgres,redis,nats,kafka,sqs}` | Downward infrastructure drivers |

---

## Consequences

- **Simpler installs & discovery:** Users run `pnpm add latticejs` or `pnpm add latticejs-core latticejs-http` with standard npm automation tokens (`NPM_TOKEN`) in GitHub Actions without needing npm org seat configuration.
- **Internal workspace consistency:** `tsconfig.base.json` paths, `biome.json` package import rules, `package.json` dependencies (`workspace:*`), and all documentation specs align 1:1 to `latticejs-*`.
- **Reversibility:** Changing public package names again after `v0.1.0` hits npm would constitute a breaking migration and would require publishing deprecation wrappers under `latticejs-*`.
