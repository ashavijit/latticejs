# API Reference: `latticejs-cli`

`latticejs-cli` exposes the `lattice` binary (`16` commands) for scaffolding, hot-reload development, static AST analysis, AOT builds, OpenAPI/AsyncAPI emission, architecture review, diffing, impact queries, and launching the standalone Devtools web UI.

```bash
npm install -D latticejs-cli
npx lattice --help
```

---

## Project Configuration (`lattice.config.ts`)

Use `defineLatticeConfig(config)` so CLI commands locate your application entrypoint and root module lazily:

```ts
import { defineLatticeConfig } from "latticejs-cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  outDir: "dist",
  watch: ["src"],
})
```

### Exit Codes (`ExitCode`)

- `0` (`Ok`) — Command succeeded cleanly.
- `1` (`Error`) — Runtime failure, invalid graph error, or missing project config.
- `2` (`InvalidArgs`) — Unknown flag or missing positional argument (`ArgError`).
- `3` (`WarningEscalated`) — Advisory warnings encountered with `--strict`.

---

## Complete Command Reference (All 16 Commands)

### 1. Scaffolding & Code Generation

- **`lattice new <directory>`**
  Scaffolds a full starter project (`package.json`, `tsconfig.json`, `lattice.config.ts`, `src/`, `tests/`).
  Flags: `--functional`, `--dry-run`, `--force`.
- **`lattice generate <schematic> <name>`** (alias `lattice g`)
  Generates boilerplate modules, controllers, services, DTOs, guards, or events.
  Schematics (`SCHEMATICS`): `module`, `controller`, `service`, `dto`, `event`, `guard`, `resource`.
  Flags: `--module <name>`, `--dry-run`, `--force`.

### 2. Development & Production Execution

- **`lattice dev`**
  Starts `entry` under watch mode restarting cleanly when files under `watch` change.
  Flags: `--ui` (mounts live Devtools UI), `--ui-port <n>`.
- **`lattice build`**
  Constructs the Application Graph and emits disposable deterministic artifacts into `outDir` (`graph.json`, `routes.json`, `providers.json`, `schemas.json`, `aot.manifest.json`, and optional `app.config.metadata.json`).
  Flags:
  - `--static` — Parses TypeScript ASTs (`analyzeProject`) with **zero runtime execution** and zero database/env connections.
  - `--strict` — Fails build on any validation warning.
  - `--out-dir <dir>` (`-o`) — Custom build artifact directory (default `dist`).
  - `--no-metadata` — Skips generating `app.config.metadata.json`.
- **`lattice start`**
  Executes the production entrypoint using Node directly.

### 3. Inspection, API Specs & Visual Devtools

- **`lattice graph`**
  Exports the full `ApplicationGraph` including modules, providers, tenant variants, routes (HTTP + WS), events, workflows, queues, and dependency edges.
  Flags: `--format tree|mermaid|dot|json|html`, `--include-internal`, `--out <file>`, `--static`.
- **`lattice routes`**
  Prints the compiled route table (`METHOD`, `PATH`, `HANDLER`, `CONTRACTS`).
  Flags: `--method <METHOD>`, `--path <substring>`, `--json`.
- **`lattice modules`**
  Lists every module alongside its exports, providers, controllers, and global/internal flags.
- **`lattice openapi`**
  Emits the derived **OpenAPI 3.1.0** document JSON from routes and DTO schemas.
  Flags: `--out <file>`, `--title <str>`, `--version <str>`, `--pretty`.
- **`lattice asyncapi`**
  Emits the derived **AsyncAPI 3.0.0** document JSON across events, queues, and WebSockets.
  Flags: `--out <file>`, `--title <str>`, `--version <str>`, `--pretty`.
- **`lattice ui`**
  Starts the standalone interactive Devtools web explorer (`createDevtoolsHandler`) serving `/__lattice` and `/__lattice/api/{graph,doctor,mermaid,dot,state}`.
  Flags: `--port <n>` (default `4100`), `--host <addr>` (default `127.0.0.1`).
- **`lattice info`**
  Displays workspace metadata, Lattice version, root module, node counts, and checksum.

### 4. Architecture Verification & CI Gates

- **`lattice doctor`**
  Runs `runDoctor(graph)` advisory checks (`uncontracted-route`, `orphan-event`, `unused-export`, `god-module`, `deep-import-chain`).
  Flags: `--strict` (exits `3` if warnings found), `--static [graph.json]`, `--json`.
- **`lattice diff <before.json> <after.json>`**
  Compares two serialized `graph.json` snapshots (`diffGraphs`) and prints added, removed, and mutated node IDs. Exits non-zero cleanly when differences exist under CI drift checks.
- **`lattice impact <nodeId>`**
  Computes direct dependencies (`dependenciesOf`) and transitive downstream blast radius (`dependentsOf`) for any provider, route, or event node ID (for example `provider:orders/OrdersService`).

## Example CI Verification Script

```bash
# 1. Zero-secret static AOT build
npx lattice build --static --no-metadata

# 2. Enforce clean graph architecture & contract coverage
npx lattice doctor --static dist/graph.json --strict

# 3. Export up-to-date API contracts
npx lattice openapi --out=dist/openapi.json
npx lattice asyncapi --out=dist/asyncapi.json

# 4. Launch visual explorer locally during development
npx lattice ui --port=4100
```

---

## Programmatic CLI & Custom Command Authoring

`latticejs-cli` exports its internal argument parser (`parseArgs`, `defineCommand`, `suggest`) and terminal formatting helpers (`table`, `tree`, `color`, `symbol`) so platform teams can build workspace-specific commands using the same UX conventions:

```ts
import { defineCommand, ExitCode } from "latticejs-cli"

export const smokeCommand = defineCommand({
  name: "smoke",
  summary: "Verify compiled graph health cleanly.",
  flags: {
    strict: { type: "boolean", description: "Escalate warnings cleanly." },
  },
  async run({ args, out }) {
    out(`Running smoke check (strict=${Boolean(args.flags["strict"])})`)
    return ExitCode.Ok
  },
})
```

### `lattice generate` (`g`) Blueprint Reference

Running `npx lattice generate <schematic> <name>` supports previewing exact file writes safely first:

| Schematic | Aliases / Files Created | Key Flags |
| --- | --- | --- |
| `module` | `<name>.module.ts` declaring clean `@Module({ name })` | `--dry-run`, `--force` |
| `controller` | `<name>.controller.ts` wired with `@Controller` + DTO stub | `--module <name>` |
| `service` | `<name>.service.ts` annotated with `@Injectable()` | `--module <name>` |
| `dto` | `<name>.dto.ts` defining typed `dto()` + `Infer<...>` | `--dry-run` |
| `event` | `<name>.event.ts` defining typed `event()` payload | `--dry-run` |
| `guard` | Named `NamedStage` middleware guard helper | `--dry-run` |
| `resource` | Full vertical slice (`module`, `controller`, `service`, `dto`, spec) | `--functional`, `--dry-run` |

### `lattice ui` Live Endpoints Reference

When running `npx lattice ui --port=4100 --host=127.0.0.1`, the server exposes:
- `GET /` & `GET /__lattice` — Self-contained interactive HTML Devtools SPA
- `GET /__lattice/api/graph` — Live normalized `ApplicationGraph` JSON
- `GET /__lattice/api/doctor` — Current `runDoctor` diagnostics array
- `GET /__lattice/api/mermaid` & `GET /__lattice/api/dot` — Plain-text diagram exports
- `GET /__lattice/api/state` — Process uptime, Node memory RSS/heap, built `dist/*` byte sizes, and parsed `aot.manifest.json` stages

## Related Reading

- [Static AST, AOT Boot & Deployment](/docs/guides/aot-and-production-deployment) — CI automation & `bootAot` usage.
- [API Reference: `latticejs-devtools`](/docs/packages/devtools) — Underlying programmatic APIs behind `lattice cli`.
- [Application Graph IR](/docs/concepts/application-graph) — Complete breakdown of `graph.json` node structures.
