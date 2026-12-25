import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { serializeGraph } from "@latticejs/core"
import {
  filterGraphForDisplay,
  renderDevtoolsHtml,
  renderGraphDot,
  renderGraphMermaid,
} from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"
import { type TreeNode, tree } from "../ui/table.js"

/** Renders the dependency graph in one of several formats. */
export const graphCommand = defineCommand({
  name: "graph",
  summary: "Show the application graph.",
  description:
    "Builds the Application Graph and renders it. Nothing is constructed and no lifecycle hook runs, so this is safe against a production configuration.",
  flags: {
    format: {
      type: "enum",
      short: "f",
      choices: ["tree", "mermaid", "json", "dot", "html"],
      default: "tree",
      description: "Output format.",
    },
    out: {
      type: "string",
      short: "o",
      placeholder: "file",
      description: "Write output to a file instead of stdout (useful with --format=html).",
    },
    internal: { type: "boolean", description: "Include framework-internal modules." },
  },
  examples: [
    "lattice graph",
    "lattice graph --format=mermaid",
    "lattice graph --format=html --out=graph.html",
    "lattice graph -f json > graph.json",
  ],

  async run({ args, cwd, out, err }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)
    const format = args.flags["format"] as string
    const includeInternal = args.flags["internal"] === true

    const filtered = filterGraphForDisplay(graph, includeInternal)

    let rendered: string
    if (format === "json" || args.flags["json"] === true) {
      rendered = serializeGraph(filtered)
    } else if (format === "mermaid") {
      rendered = renderGraphMermaid(graph, { includeInternal })
    } else if (format === "dot") {
      rendered = renderGraphDot(graph, { includeInternal })
    } else if (format === "html") {
      rendered = renderDevtoolsHtml(graph, {
        title: `LatticeJS Graph — ${project.packageJson.name}`,
      })
    } else {
      rendered = toTree(filtered)
    }

    const target = args.flags["out"] as string | undefined
    if (target !== undefined) {
      const resolved = isAbsolute(target) ? target : join(project.root, target)
      mkdirSync(dirname(resolved), { recursive: true })
      writeFileSync(resolved, `${rendered}\n`)
      err(`  ${symbol.success()} Wrote ${color.bold(resolved)}`)
      return ExitCode.Ok
    }

    out(rendered)
    return ExitCode.Ok
  },
})

function toTree(graph: ReturnType<typeof filterGraphForDisplay>): string {
  const byModule = new Map<string, (typeof graph.providers)[number][]>()
  for (const node of graph.providers) {
    const bucket = byModule.get(node.module) ?? []
    bucket.push(node)
    byModule.set(node.module, bucket)
  }

  const nodes: TreeNode[] = graph.modules.map((module) => ({
    label: `${color.bold(module.name)}${module.global ? color.gray(" (global)") : ""}`,
    children: (byModule.get(module.id) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((provider) => ({
        label: [
          provider.role === "controller" ? color.cyan(provider.name) : provider.name,
          color.gray(`· ${provider.scope}`),
          provider.visibility === "public" ? color.green("public") : color.gray("internal"),
          provider.variantOf === undefined ? "" : color.magenta(`@${provider.variantOf}`),
        ]
          .filter((part) => part !== "")
          .join(" "),
      })),
  }))

  return `\n${tree(nodes)}\n`
}
