import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { suggest } from "../args/parser.js"
import { defineCommand, ExitCode } from "../command.js"
import { findConfig, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"
import { renderSchematic, SCHEMATICS, type SchematicKind } from "./templates.js"

/** Scaffolds framework building blocks. */
export const generateCommand = defineCommand({
  name: "generate",
  summary: "Scaffold a module, service, controller, contract or plugin.",
  description: `Writes conventional files for one of: ${SCHEMATICS.join(", ")}. Existing files are never overwritten unless --force is passed.`,
  positionals: [
    { name: "kind", description: `What to generate (${SCHEMATICS.join(" | ")}).`, required: true },
    { name: "name", description: "Name of the thing, in any casing.", required: true },
  ],
  flags: {
    force: { type: "boolean", description: "Overwrite files that already exist." },
    dryRun: { type: "boolean", short: "d", description: "Show what would be written and stop." },
    dir: { type: "string", placeholder: "path", description: "Source directory. Defaults to src." },
  },
  examples: [
    "lattice generate resource users",
    "lattice generate service billing/invoices",
    "lattice g dto CreateUser --dry-run",
  ],

  async run({ args, cwd, out, err }) {
    const [kind, name] = args.positionals

    if (kind === undefined || name === undefined) {
      err(color.red("  Usage: lattice generate <kind> <name>"))
      err(color.gray(`  Kinds: ${SCHEMATICS.join(", ")}`))
      return ExitCode.Usage
    }

    if (!SCHEMATICS.includes(kind as SchematicKind)) {
      err(color.red(`  Unknown schematic "${kind}".`))
      const hint = suggest(kind, SCHEMATICS)
      if (hint !== undefined) err(color.gray(`  ${hint}`))
      err(color.gray(`  Kinds: ${SCHEMATICS.join(", ")}`))
      return ExitCode.Usage
    }

    const configPath = findConfig(cwd)
    const root = configPath === undefined ? cwd : dirname(configPath)
    let sourceDir = args.flags["dir"] as string | undefined
    if (sourceDir === undefined && configPath !== undefined) {
      try {
        const project = await loadProject(cwd)
        sourceDir = project.config.sourceDir
      } catch {
        // Config may not be importable without a TS runner; fall back to default.
      }
    }
    sourceDir ??= "src"

    let files: ReturnType<typeof renderSchematic>
    try {
      files = renderSchematic(kind as SchematicKind, name, sourceDir)
    } catch (error) {
      err(color.red(`  ${error instanceof Error ? error.message : String(error)}`))
      return ExitCode.Usage
    }
    const dryRun = args.flags["dryRun"] === true
    const force = args.flags["force"] === true

    const conflicts = files.filter((file) => existsSync(join(root, file.path)))
    if (conflicts.length > 0 && !force) {
      err()
      err(color.red("  These files already exist:"))
      for (const file of conflicts) err(`    ${file.path}`)
      err()
      err(color.gray("  Pass --force to overwrite them."))
      return ExitCode.Failure
    }

    out()
    for (const file of files) {
      const target = join(root, file.path)

      if (!dryRun) {
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, file.contents)
      }

      out(`  ${dryRun ? color.gray("would write") : symbol.success()} ${file.path}`)
    }

    out()
    if (dryRun) {
      out(color.dim("  Nothing written — this was a dry run."))
    } else if (kind === "resource" || kind === "module") {
      out(color.gray("  Import the new module in your root module to wire it in."))
    }
    out()

    return ExitCode.Ok
  },
})
