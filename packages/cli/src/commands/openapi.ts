import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

const REGISTRY_KEY = Symbol.for("latticejs.openapi.documents")

/**
 * Reads the document off the shared registry rather than importing `@latticejs/http`:
 * the CLI depends only on core, and the registry is keyed with `Symbol.for` precisely so
 * the application's own copy of the http package can hand the document across.
 */
function documentFor(graph: object): unknown {
  const scope = globalThis as { [REGISTRY_KEY]?: WeakMap<object, unknown> }
  return scope[REGISTRY_KEY]?.get(graph)
}

/** Emits the OpenAPI 3.1 document generated from the application's contracts. */
export const openapiCommand = defineCommand({
  name: "openapi",
  summary: "Generate the OpenAPI 3.1 document.",
  description:
    "Builds the application graph and emits the OpenAPI document assembled from the routing table and its contracts. The same contracts validate requests at runtime, so the document cannot drift from behaviour.",
  flags: {
    out: {
      type: "string",
      short: "o",
      placeholder: "file",
      description: "Write to a file instead of stdout.",
    },
  },
  examples: ["lattice openapi > openapi.json", "lattice openapi --out openapi.json"],

  async run({ args, cwd, out, err }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)
    const document = documentFor(graph)

    if (document === undefined) {
      err(color.red("  No OpenAPI document was generated."))
      err(
        color.gray(
          "  Import @latticejs/http's HttpModule in your root module — the document is assembled from its routing table.",
        ),
      )
      return ExitCode.Failure
    }

    const rendered = `${JSON.stringify(document, null, 2)}\n`
    const target = args.flags["out"] as string | undefined

    if (target === undefined) {
      out(rendered.trimEnd())
      return ExitCode.Ok
    }

    const path = isAbsolute(target) ? target : join(project.root, target)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, rendered)
    err(`  ${symbol.success()} Wrote ${color.bold(path)}`)
    return ExitCode.Ok
  },
})
