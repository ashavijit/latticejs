import { dependenciesOf, dependentsOf, moduleSurface } from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

/** Reports the blast radius of a provider or the surface of a module. */
export const impactCommand = defineCommand({
  name: "impact",
  summary: "Show what depends on a provider or belongs to a module.",
  description:
    "Inspects the Application Graph to show transitive dependents and dependencies for a provider, or every node belonging to a module.",
  positionals: [
    {
      name: "nodeId",
      description: "Provider id/name or module id/name to inspect.",
      required: true,
    },
  ],
  examples: [
    "lattice impact provider:app/UsersService",
    "lattice impact UsersService",
    "lattice impact module:users --json",
  ],

  async run({ args, cwd, out, err, json }) {
    const [target] = args.positionals
    if (target === undefined) {
      err(color.red("  Usage: lattice impact <nodeId>"))
      return ExitCode.Usage
    }

    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)

    const mod = graph.modules.find((node) => node.id === target || node.name === target)
    if (mod !== undefined && (target.startsWith("module:") || !hasProvider(graph, target))) {
      const surface = moduleSurface(graph, mod.id)
      if (args.flags["json"] === true) {
        json({ target: mod.id, kind: "module", surface })
        return ExitCode.Ok
      }

      out()
      out(`  ${color.bold(mod.id)} ${color.gray(`(${surface.length} nodes)`)}`)
      out()
      for (const id of surface) out(`    ${symbol.bullet()} ${id}`)
      out()
      return ExitCode.Ok
    }

    const provider =
      graph.providers.find((node) => node.id === target) ??
      graph.providers.find((node) => node.name === target)

    if (provider === undefined) {
      err(color.red(`  No provider or module matching "${target}" found in the graph.`))
      return ExitCode.Failure
    }

    const dependents = dependentsOf(graph, provider.id)
    const dependencies = dependenciesOf(graph, provider.id)

    if (args.flags["json"] === true) {
      json({
        target: provider.id,
        kind: "provider",
        dependents: dependents.map((node) => node.id),
        dependencies: dependencies.map((node) => node.id),
      })
      return ExitCode.Ok
    }

    out()
    out(`  ${color.bold(provider.id)}`)
    out()
    out(`  ${color.bold("Dependents")} ${color.gray(`(${dependents.length})`)}`)
    if (dependents.length === 0) {
      out(`    ${color.dim("none")}`)
    } else {
      for (const node of dependents) out(`    ${symbol.arrow()} ${node.id}`)
    }
    out()
    out(`  ${color.bold("Dependencies")} ${color.gray(`(${dependencies.length})`)}`)
    if (dependencies.length === 0) {
      out(`    ${color.dim("none")}`)
    } else {
      for (const node of dependencies) out(`    ${symbol.bullet()} ${node.id}`)
    }
    out()

    return ExitCode.Ok
  },
})

function hasProvider(
  graph: { providers: readonly { id: string; name: string }[] },
  target: string,
): boolean {
  return graph.providers.some((node) => node.id === target || node.name === target)
}
