import type { FlagSpecs, ParsedArgs, PositionalSpec } from "./args/parser.js"

/** Everything a command is handed when it runs. */
export interface CommandContext {
  readonly args: ParsedArgs
  readonly cwd: string
  /** Writes a line to stdout. */
  out(line?: string): void
  /** Writes a line to stderr, so it stays out of piped output. */
  err(line?: string): void
  /** Emits a JSON document and nothing else. Used by `--json`. */
  json(value: unknown): void
}

/** Exit codes the CLI uses, so scripts can branch on them. */
export const ExitCode = {
  Ok: 0,
  Failure: 1,
  /** Bad flags, unknown command, missing argument. */
  Usage: 2,
  /** The command ran and found problems: doctor warnings, a failed check. */
  Diagnostics: 3,
} as const

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode]

export interface Command {
  readonly name: string
  readonly summary: string
  /** Longer text shown by `lattice help <command>`. */
  readonly description?: string
  readonly positionals?: readonly PositionalSpec[]
  readonly flags?: FlagSpecs
  readonly examples?: readonly string[]
  /** Hidden from the command list but still runnable. */
  readonly hidden?: boolean
  run(context: CommandContext): Promise<ExitCode> | ExitCode
}

/** Declares a command. */
export function defineCommand(command: Command): Command {
  return command
}

/** Flags every command accepts. */
export const GLOBAL_FLAGS: FlagSpecs = {
  help: { type: "boolean", short: "h", description: "Show help for this command." },
  json: { type: "boolean", description: "Emit machine-readable JSON instead of a report." },
  color: {
    type: "boolean",
    default: true,
    description: "Colourize output. Use --no-color to disable.",
  },
  cwd: { type: "string", placeholder: "path", description: "Run as if started in this directory." },
}
