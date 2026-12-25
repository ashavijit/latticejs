import { mkdirSync, writeFileSync } from "node:fs"
import { isAbsolute, join, relative } from "node:path"
import {
  type ApplicationGraph,
  type GraphIssue,
  serializeGraph,
  validateGraph,
} from "@latticejs/core"
import { analyzeProject, buildArtifacts } from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { buildMetadata, METADATA_FILE, renderMetadata } from "../metadata/app-metadata.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

/** Version reported in generated artifacts. */
export const CLI_VERSION = "0.1.0"

/**
 * Emits the build artifacts derived from the graph.
 *
 * Everything written here is derived and disposable: deleting `dist` and rebuilding produces
 * byte-identical output for the same source, which is what makes the artifacts safe to
 * check in a CI cache or diff in review.
 */
export const buildCommand = defineCommand({
  name: "build",
  summary: "Build the application graph and emit its artifacts.",
  description: `Writes graph.json, routes.json, providers.json, schemas.json, aot.manifest.json and ${METADATA_FILE} into the output directory.`,
  flags: {
    outDir: {
      type: "string",
      short: "o",
      placeholder: "dir",
      description: "Where artifacts are written.",
    },
    strict: { type: "boolean", description: "Fail the build on any graph warning." },
    static: {
      type: "boolean",
      description: "Analyze TypeScript AST statically without importing or executing app files.",
    },
    metadata: { type: "boolean", default: true, description: `Write ${METADATA_FILE}.` },
  },
  examples: [
    "lattice build",
    "lattice build --static",
    "lattice build --strict",
    "lattice build --out-dir=build",
  ],

  async run({ args, cwd, out, err }) {
    const project = await loadProject(cwd)
    const started = Date.now()
    const useStatic = args.flags["static"] === true

    let graph: ApplicationGraph
    let issues: readonly GraphIssue[]

    if (useStatic) {
      const analyzed = analyzeProject({
        root: project.root,
        ...(project.config.sourceDir === undefined ? {} : { sourceDir: project.config.sourceDir }),
      })
      graph = analyzed.graph
      issues = validateGraph(graph, [])
    } else {
      const inspected = await inspectProject(project)
      graph = inspected.graph
      issues = inspected.issues
    }

    const warnings = issues.filter((issue) => issue.severity === "warning")
    const strict = args.flags["strict"] === true || project.config.strict === true

    if (strict && warnings.length > 0) {
      err()
      err(color.red(`  Build failed: ${warnings.length} graph warning(s) with --strict.`))
      for (const issue of warnings) err(`  ${symbol.warning()} ${issue.message}`)
      err()
      return ExitCode.Failure
    }

    const outDir = (args.flags["outDir"] as string | undefined) ?? project.outDir
    const resolved = isAbsolute(outDir) ? outDir : join(project.root, outDir)
    mkdirSync(resolved, { recursive: true })

    const artifacts: { file: string; bytes: number }[] = []

    const write = (name: string, contents: string): void => {
      const path = join(resolved, name)
      writeFileSync(path, contents)
      artifacts.push({ file: relative(project.root, path), bytes: Buffer.byteLength(contents) })
    }

    const built = buildArtifacts(graph)
    write("graph.json", `${serializeGraph(built.graph)}\n`)
    write("routes.json", `${JSON.stringify(built.routes, null, 2)}\n`)
    write("providers.json", `${JSON.stringify(built.providers, null, 2)}\n`)
    write("schemas.json", `${JSON.stringify(built.schemas, null, 2)}\n`)
    write("aot.manifest.json", `${JSON.stringify(built.manifest, null, 2)}\n`)

    if (args.flags["metadata"] !== false) {
      const metadata = buildMetadata({
        graph,
        issues,
        project: {
          name: project.packageJson.name,
          version: project.packageJson.version,
          root: project.root,
          entry: project.config.entry ?? null,
        },
        generator: { name: "@latticejs/cli", version: CLI_VERSION },
      })

      const path = join(project.root, METADATA_FILE)
      const contents = renderMetadata(metadata)
      writeFileSync(path, contents)
      artifacts.push({ file: METADATA_FILE, bytes: Buffer.byteLength(contents) })
    }

    out()
    out(
      `  ${symbol.success()} Built in ${color.bold(`${Date.now() - started}ms`)} ${color.dim(`(${built.checksum.slice(0, 18)})`)}`,
    )
    out()
    for (const artifact of artifacts) {
      out(`    ${color.gray(artifact.file.padEnd(32))}${color.dim(formatBytes(artifact.bytes))}`)
    }
    out()

    if (warnings.length > 0) {
      out(color.yellow(`  ${warnings.length} warning(s). Run \`lattice doctor\` for detail.`))
      out()
    }

    return ExitCode.Ok
  },
})

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
