import { defineCommand, ExitCode } from "../command.js"
import { findConfig, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"
import { CLI_VERSION } from "./build.js"

/** Reports the environment, for a bug report. */
export const infoCommand = defineCommand({
  name: "info",
  summary: "Show environment and project information.",
  description: "Prints what a bug report needs: versions, platform, and what the CLI can see.",
  examples: ["lattice info", "lattice info --json"],

  async run({ args, cwd, out, json }) {
    const configPath = findConfig(cwd)
    const details: Record<string, unknown> = {
      cli: CLI_VERSION,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      cwd,
      config: configPath ?? null,
    }

    if (configPath !== undefined) {
      try {
        const project = await loadProject(cwd)
        details["project"] = `${project.packageJson.name}@${project.packageJson.version}`
        details["outDir"] = project.outDir
        details["entry"] = project.config.entry ?? null
      } catch (error) {
        details["projectError"] = error instanceof Error ? error.message : String(error)
      }
    }

    if (args.flags["json"] === true) {
      json(details)
      return ExitCode.Ok
    }

    out()
    out(`  ${color.bold("LatticeJS")}`)
    out()
    for (const [key, value] of Object.entries(details)) {
      const rendered = value === null ? color.gray("not found") : String(value)
      out(`  ${color.gray(key.padEnd(14))}${rendered}`)
    }
    out()
    out(
      configPath === undefined
        ? `  ${symbol.warning()} ${color.yellow("No lattice.config.ts — run `lattice new <name>` to scaffold one.")}`
        : `  ${symbol.success()} Project detected.`,
    )
    out()

    return ExitCode.Ok
  },
})
