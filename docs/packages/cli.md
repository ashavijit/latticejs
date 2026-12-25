# @latticejs/cli

The `lattice` command line. Zero runtime dependencies — parser, colour, tables and trees
are all in-package.

**Status:** Implemented and tested · **Written from the code, 2026-08-23** · Depends on core only
(reads http's OpenAPI output through a `Symbol.for` registry, never a static import)

---

## Commands

| Command | Alias | Does |
| --- | --- | --- |
| `new <name>` | `n` | Scaffold a project (`minimal`, `rest-api`, `saas` templates) that runs immediately |
| `generate <kind> <name>` | `g` | Schematics: `module service controller dto resource plugin middleware` — conventional files, `--dry-run`, never overwrites without `--force` |
| `dev` | `d` | Run the entry file, watch sources, debounce, restart after the previous process exits; `--ui` mounts Devtools |
| `build` | `b` | Emit `dist/{graph,routes,providers,schemas,aot.manifest}.json` + **`app.config.metadata.json`** (`--static` skips runtime imports) |
| `start` | | Run the compiled entry with `NODE_ENV=production` and `LATTICE_AOT_MANIFEST` when present |
| `graph` | | Render the Application Graph: `--format=tree\|mermaid\|json\|dot\|html`, `--out`, `--internal` |
| `routes` | `r` | The routing table exactly as the runtime matches it, contracts included; `--method`, `--filter` |
| `openapi` | | Emit the OpenAPI 3.1 document (stdout or `--out`) |
| `asyncapi` | | Emit the AsyncAPI 3.0 document for events, queues, and WebSockets (stdout or `--out`) |
| `modules` | `m` | Modules with provider/controller/export/import counts and flags |
| `doctor` | | Every validation finding with its fix; exit 3 on warnings, `--strict` escalates to 1 |
| `diff` | | Compare two Application Graphs (`diffGraphs`) |
| `impact` | | Query dependents, dependencies, and module surface (`dependentsOf`, `dependenciesOf`, `moduleSurface`) |
| `ui` | | Launch the interactive Devtools web explorer on `http://127.0.0.1:4100/__lattice` |
| `info` | | Environment + project details for a bug report |

Every command accepts `--json`, `--no-color`, `--cwd`, `--help`. Flags work in kebab- and
camelCase. Typos get a suggestion (`rotues` → *Did you mean "routes"?*). Exit codes:
`0` ok · `1` failure · `2` usage · `3` diagnostics.

## Project model

`lattice.config.{ts,js,mts,mjs}` found by walking up from cwd:

```ts
export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),  // lazy: --help stays fast
  watch: ["src"],
  outDir: "dist",
  strict: false,
})
```

Inspection commands go through `Application.inspect` — the graph is built and plugins
contribute routes/events, but **nothing is constructed**: no provider, no lifecycle hook,
no socket. Running `lattice graph` against production config cannot touch your database.
A TypeScript config under plain Node produces a targeted error (run via `tsx`, or use
`.js`) rather than `ERR_UNKNOWN_FILE_EXTENSION`.

## app.config.metadata.json

Written to the project root by `lattice build`. JSONC: a real `// AUTO generated dont edit`
banner plus the same warning in a `"//"` key for comment-stripping readers (`parseJsonc` is
exported). Deterministically sorted, so diffs show real changes only. Contains: generator +
versions, project, runtime, root module, counts (framework-internal modules excluded),
every module/provider/route (with contracts and tenant variants) and every diagnostic with
its fix. Derived and disposable — nothing reads it back into the runtime.
