import type { ApplicationGraph, ProviderNode } from "@latticejs/core"
import { serializeGraph } from "@latticejs/core"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color } from "../ui/color.js"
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
      choices: ["tree", "mermaid", "json", "dot"],
      default: "tree",
      description: "Output format.",
    },
    internal: { type: "boolean", description: "Include framework-internal modules." },
  },
  examples: [
    "lattice graph",
    "lattice graph --format=mermaid",
    "lattice graph -f json > graph.json",
  ],

  async run({ args, cwd, out }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)
    const format = args.flags["format"] as string
    const includeInternal = args.flags["internal"] === true

    if (format === "json" || args.flags["json"] === true) {
      out(serializeGraph(filter(graph, includeInternal)))
      return ExitCode.Ok
    }

    const filtered = filter(graph, includeInternal)
    out(
      format === "mermaid"
        ? toMermaid(filtered)
        : format === "dot"
          ? toDot(filtered)
          : toTree(filtered),
    )
    return ExitCode.Ok
  },
})

function filter(graph: ApplicationGraph, includeInternal: boolean): ApplicationGraph {
  if (includeInternal) return graph

  const modules = graph.modules.filter((node) => !node.internal)
  const kept = new Set(modules.map((node) => node.id))
  const providers = graph.providers.filter((node) => kept.has(node.module))
  const providerIds = new Set(providers.map((node) => node.id))

  return {
    ...graph,
    modules,
    providers,
    // Routes stay regardless of the owning module: a functional route registered by the
    // internal http module is still the application's public surface.
    routes: graph.routes,
    dependencies: graph.dependencies.filter(
      (edge) =>
        (kept.has(edge.from) || providerIds.has(edge.from)) &&
        (kept.has(edge.to) || providerIds.has(edge.to)),
    ),
  }
}

function toTree(graph: ApplicationGraph): string {
  const byModule = new Map<string, ProviderNode[]>()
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

function toMermaid(graph: ApplicationGraph): string {
  const id = createIdMapper()
  const lines = ["graph TD"]

  for (const module of graph.modules) {
    lines.push(`  ${id(module.id)}["${escapeLabel(module.name)}"]`)
  }

  for (const edge of graph.dependencies) {
    if (edge.kind !== "imports") continue
    lines.push(`  ${id(edge.from)} --> ${id(edge.to)}`)
  }

  return lines.join("\n")
}

function toDot(graph: ApplicationGraph): string {
  const id = createIdMapper()
  const lines = ["digraph application {", '  rankdir="LR";', "  node [shape=box];"]

  for (const provider of graph.providers) {
    lines.push(`  ${id(provider.id)} [label="${escapeLabel(provider.name)}"];`)
  }

  for (const edge of graph.dependencies) {
    if (edge.kind !== "provides") continue
    lines.push(`  ${id(edge.from)} -> ${id(edge.to)};`)
  }

  lines.push("}")
  return lines.join("\n")
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

function createIdMapper(): (raw: string) => string {
  const assigned = new Map<string, string>()
  const used = new Set<string>()
  return (raw: string): string => {
    const existing = assigned.get(raw)
    if (existing !== undefined) return existing
    const base = raw.replace(/[^A-Za-z0-9_]/g, "_")
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base}_${suffix}`
      suffix += 1
    }
    assigned.set(raw, candidate)
    used.add(candidate)
    return candidate
  }
}
