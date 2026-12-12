import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"
import { parseGraph } from "@latticejs/core"
import { diffGraphs } from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

/** Compares the current application graph against a baseline graph.json. */
export const diffCommand = defineCommand({
  name: "diff",
  summary: "Compare the current graph against a baseline graph.json.",
  description:
    "Loads a previously serialized graph.json and diffs it against the current application graph, reporting added, removed and changed nodes.",
  positionals: [
    { name: "baseline", description: "Path to a baseline graph.json file.", required: true },
  ],
  flags: {
    failOnChange: {
      type: "boolean",
      description: "Exit non-zero when the graph differs from the baseline.",
    },
  },
  examples: [
    "lattice diff dist/graph.json",
    "lattice diff baseline.json --json",
    "lattice diff main-graph.json --fail-on-change",
  ],

  async run({ args, cwd, out, err, json }) {
    const [baseline] = args.positionals
    if (baseline === undefined) {
      err(color.red("  Usage: lattice diff <baseline>"))
      return ExitCode.Usage
    }

    const baselinePath = isAbsolute(baseline) ? baseline : resolve(cwd, baseline)
    if (!existsSync(baselinePath)) {
      err(color.red(`  Baseline graph not found: ${baselinePath}`))
      return ExitCode.Usage
    }

    const before = parseGraph(readFileSync(baselinePath, "utf8"))
    const project = await loadProject(cwd)
    const { graph: after } = await inspectProject(project)
    const diff = diffGraphs(before, after)

    const exit = args.flags["failOnChange"] === true && !diff.clean ? ExitCode.Failure : ExitCode.Ok

    if (args.flags["json"] === true) {
      json(diff)
      return exit
    }

    out()
    if (diff.clean) {
      out(`  ${symbol.success()} ${color.green("No graph changes.")}`)
      out()
      return exit
    }

    for (const id of diff.added) out(`  ${color.green("+")} ${id}`)
    for (const id of diff.removed) out(`  ${color.red("-")} ${id}`)
    for (const entry of diff.changed) out(`  ${color.yellow("~")} ${entry.id}`)
    out()
    out(
      color.dim(
        `  ${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed`,
      ),
    )
    out()

    return exit
  },
})
