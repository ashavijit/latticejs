import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color } from "../ui/color.js"
import { table } from "../ui/table.js"

/** Lists modules with their size and visibility. */
export const modulesCommand = defineCommand({
  name: "modules",
  summary: "List modules and what they expose.",
  flags: {
    internal: { type: "boolean", description: "Include framework-internal modules." },
  },
  examples: ["lattice modules", "lattice modules --internal"],

  async run({ args, cwd, out, json }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)

    const modules = graph.modules
      .filter((node) => args.flags["internal"] === true || !node.internal)
      .sort((a, b) => a.name.localeCompare(b.name))

    if (args.flags["json"] === true) {
      json(modules)
      return ExitCode.Ok
    }

    out()
    out(
      table(
        modules,
        [
          { header: "MODULE", value: (node) => color.bold(node.name) },
          { header: "PROVIDERS", value: (node) => String(node.providers.length), align: "right" },
          {
            header: "CONTROLLERS",
            value: (node) => String(node.controllers.length),
            align: "right",
          },
          { header: "EXPORTS", value: (node) => String(node.exports.length), align: "right" },
          { header: "IMPORTS", value: (node) => String(node.imports.length), align: "right" },
          {
            header: "FLAGS",
            value: (node) =>
              [
                node.global ? color.magenta("global") : "",
                node.internal ? color.gray("internal") : "",
              ]
                .filter((flag) => flag !== "")
                .join(" ") || color.gray("—"),
          },
        ],
        { indent: 2, empty: "No modules." },
      ),
    )
    out()

    return ExitCode.Ok
  },
})
