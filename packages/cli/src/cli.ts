import { ArgError, type FlagSpecs, parseArgs, suggest } from "./args/parser.js"
import { type Command, type CommandContext, ExitCode, GLOBAL_FLAGS } from "./command.js"
import { asyncapiCommand } from "./commands/asyncapi.js"
import { buildCommand, CLI_VERSION } from "./commands/build.js"
import { devCommand } from "./commands/dev.js"
import { diffCommand } from "./commands/diff.js"
import { doctorCommand } from "./commands/doctor.js"
import { generateCommand } from "./commands/generate.js"
import { graphCommand } from "./commands/graph.js"
import { impactCommand } from "./commands/impact.js"
import { infoCommand } from "./commands/info.js"
import { modulesCommand } from "./commands/modules.js"
import { newCommand } from "./commands/new.js"
import { openapiCommand } from "./commands/openapi.js"
import { routesCommand } from "./commands/routes.js"
import { startCommand } from "./commands/start.js"
import { uiCommand } from "./commands/ui.js"
import { ProjectError } from "./project/project.js"
import { color, setColorEnabled, supportsColor, symbol } from "./ui/color.js"

/** Every command, in the order help lists them. */
export const COMMANDS: readonly Command[] = [
  newCommand,
  generateCommand,
  devCommand,
  buildCommand,
  startCommand,
  graphCommand,
  routesCommand,
  openapiCommand,
  asyncapiCommand,
  modulesCommand,
  doctorCommand,
  diffCommand,
  impactCommand,
  uiCommand,
  infoCommand,
]

const ALIASES: Readonly<Record<string, string>> = {
  g: "generate",
  b: "build",
  d: "dev",
  r: "routes",
  m: "modules",
  n: "new",
}

export interface RunOptions {
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly out?: (line: string) => void
  readonly err?: (line: string) => void
}

/**
 * Runs the CLI and returns an exit code.
 *
 * Returning rather than calling `process.exit` is what makes every command testable: the test
 * asserts on the code and the captured output, with no process to spawn.
 */
export async function run(options: RunOptions): Promise<ExitCode> {
  const out = options.out ?? ((line: string) => process.stdout.write(`${line}\n`))
  const err = options.err ?? ((line: string) => process.stderr.write(`${line}\n`))

  const argv = [...options.argv]
  const wantsColor = !argv.includes("--no-color") && supportsColor()
  setColorEnabled(wantsColor)

  const first = argv[0]

  if (first === undefined || first === "--help" || first === "-h" || first === "help") {
    const topic = first === "help" ? argv[1] : undefined
    const command = topic === undefined ? undefined : find(topic)

    if (topic !== undefined && command === undefined) {
      err(color.red(`  Unknown command "${topic}".`))
      return ExitCode.Usage
    }

    out(command === undefined ? rootHelp() : commandHelp(command))
    return ExitCode.Ok
  }

  if (first === "--version" || first === "-v" || first === "version") {
    out(CLI_VERSION)
    return ExitCode.Ok
  }

  const command = find(first)

  if (command === undefined) {
    err(color.red(`  Unknown command "${first}".`))
    const hint = suggest(
      first,
      COMMANDS.map((entry) => entry.name),
    )
    if (hint !== undefined) err(color.gray(`  ${hint}`))
    err(color.gray("  Run `lattice --help` to see every command."))
    return ExitCode.Usage
  }

  const specs: FlagSpecs = { ...GLOBAL_FLAGS, ...command.flags }

  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs(argv.slice(1), specs)
  } catch (error) {
    if (!(error instanceof ArgError)) throw error
    err(color.red(`  ${error.message}`))
    if (error.hint !== undefined) err(color.gray(`  ${error.hint}`))
    err(color.gray(`  Run \`lattice help ${command.name}\` for usage.`))
    return ExitCode.Usage
  }

  if (parsed.flags["help"] === true) {
    out(commandHelp(command))
    return ExitCode.Ok
  }

  if (parsed.flags["color"] === false) setColorEnabled(false)

  const context: CommandContext = {
    args: parsed,
    cwd: (parsed.flags["cwd"] as string | undefined) ?? options.cwd ?? process.cwd(),
    out: (line = "") => out(line),
    err: (line = "") => err(line),
    json: (value) => out(JSON.stringify(value, null, 2)),
  }

  try {
    return await command.run(context)
  } catch (error) {
    reportFailure(error, err)
    return ExitCode.Failure
  }
}

function find(name: string): Command | undefined {
  const resolved = ALIASES[name] ?? name
  return COMMANDS.find((command) => command.name === resolved)
}

function reportFailure(error: unknown, err: (line: string) => void): void {
  const failure = error as { message?: string; fix?: string; hint?: string; format?: () => string }

  err("")
  if (error instanceof ProjectError) {
    err(`  ${symbol.failure()} ${color.red(error.message)}`)
    err(`  ${color.gray(error.hint)}`)
  } else if (typeof failure.format === "function") {
    err(
      failure
        .format()
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n"),
    )
  } else {
    err(`  ${symbol.failure()} ${color.red(failure.message ?? String(error))}`)
    if (failure.fix !== undefined) err(`  ${color.gray(failure.fix)}`)
  }
  err("")
}

function rootHelp(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length))
  const lines = [
    "",
    `  ${color.bold("lattice")} ${color.gray(`v${CLI_VERSION}`)}`,
    `  ${color.dim("A modular TypeScript runtime for building scalable applications.")}`,
    "",
    `  ${color.bold("USAGE")}`,
    `    lattice <command> [options]`,
    "",
    `  ${color.bold("COMMANDS")}`,
  ]

  for (const command of COMMANDS) {
    if (command.hidden === true) continue
    lines.push(`    ${color.cyan(command.name.padEnd(width))}  ${command.summary}`)
  }

  lines.push(
    "",
    `  ${color.bold("GLOBAL OPTIONS")}`,
    `    ${color.cyan("--help, -h".padEnd(width + 2))}  Show help.`,
    `    ${color.cyan("--version, -v".padEnd(width + 2))}  Show the version.`,
    `    ${color.cyan("--json".padEnd(width + 2))}  Emit JSON instead of a report.`,
    `    ${color.cyan("--no-color".padEnd(width + 2))}  Disable colour.`,
    `    ${color.cyan("--cwd <path>".padEnd(width + 2))}  Run as if started elsewhere.`,
    "",
    `  ${color.dim("Run `lattice help <command>` for detail on any command.")}`,
    "",
  )

  return lines.join("\n")
}

function commandHelp(command: Command): string {
  const usage = [
    "lattice",
    command.name,
    ...(command.positionals ?? []).map((positional) =>
      positional.required === true ? `<${positional.name}>` : `[${positional.name}]`,
    ),
    "[options]",
  ].join(" ")

  const lines = [
    "",
    `  ${color.bold(usage)}`,
    "",
    `  ${command.description ?? command.summary}`,
    "",
  ]

  if (command.positionals !== undefined && command.positionals.length > 0) {
    lines.push(`  ${color.bold("ARGUMENTS")}`)
    const width = Math.max(...command.positionals.map((positional) => positional.name.length))
    for (const positional of command.positionals) {
      lines.push(`    ${color.cyan(positional.name.padEnd(width))}  ${positional.description}`)
    }
    lines.push("")
  }

  const flags = Object.entries({ ...command.flags, ...GLOBAL_FLAGS })
  if (flags.length > 0) {
    lines.push(`  ${color.bold("OPTIONS")}`)
    const rendered = flags.map(([name, spec]) => ({
      label: [
        `--${kebab(name)}`,
        spec.short === undefined ? "" : `, -${spec.short}`,
        spec.type === "boolean" ? "" : ` <${spec.placeholder ?? spec.type}>`,
      ].join(""),
      spec,
    }))
    const width = Math.max(...rendered.map((entry) => entry.label.length))

    for (const entry of rendered) {
      const extra = [
        entry.spec.choices === undefined ? "" : color.gray(` (${entry.spec.choices.join(" | ")})`),
        entry.spec.default === undefined
          ? ""
          : color.gray(` [default: ${String(entry.spec.default)}]`),
      ].join("")
      lines.push(`    ${color.cyan(entry.label.padEnd(width))}  ${entry.spec.description}${extra}`)
    }
    lines.push("")
  }

  if (command.examples !== undefined && command.examples.length > 0) {
    lines.push(`  ${color.bold("EXAMPLES")}`)
    for (const example of command.examples) lines.push(`    ${color.gray(example)}`)
    lines.push("")
  }

  return lines.join("\n")
}

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()
}
