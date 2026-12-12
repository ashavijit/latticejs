/** How a flag is spelled and what it accepts. */
export interface FlagSpec {
  readonly type: "string" | "number" | "boolean" | "enum"
  readonly description: string
  readonly short?: string
  readonly default?: string | number | boolean
  readonly choices?: readonly string[]
  /** Shown in help as `--flag <placeholder>`. */
  readonly placeholder?: string
}

export type FlagSpecs = Readonly<Record<string, FlagSpec>>

/** A positional argument a command accepts. */
export interface PositionalSpec {
  readonly name: string
  readonly description: string
  readonly required?: boolean
  readonly variadic?: boolean
}

export interface ParsedArgs {
  readonly positionals: readonly string[]
  readonly flags: Readonly<Record<string, string | number | boolean>>
  /** Everything after a bare `--`, passed through untouched. */
  readonly passthrough: readonly string[]
}

export class ArgError extends Error {
  readonly hint: string | undefined

  constructor(message: string, hint?: string) {
    super(message)
    this.name = "ArgError"
    this.hint = hint
  }
}

/**
 * Parses argv against a command's declared flags.
 *
 * Unknown flags are rejected rather than ignored, with a suggestion when one is a near miss —
 * a silently dropped `--fromat=json` produces the wrong output and no explanation, which is
 * worse than failing.
 *
 * @throws {ArgError} On an unknown flag, a missing value, or a value outside `choices`.
 */
export function parseArgs(argv: readonly string[], specs: FlagSpecs): ParsedArgs {
  const positionals: string[] = []
  const flags: Record<string, string | number | boolean> = {}
  const passthrough: string[] = []

  const byShort = new Map<string, string>()
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.short !== undefined) byShort.set(spec.short, name)
    if (spec.default !== undefined) flags[name] = spec.default
  }

  let index = 0
  while (index < argv.length) {
    const token = argv[index] as string

    if (token === "--") {
      passthrough.push(...argv.slice(index + 1))
      break
    }

    if (!token.startsWith("-") || token === "-") {
      positionals.push(token)
      index += 1
      continue
    }

    const isLong = token.startsWith("--")
    const equals = token.indexOf("=")
    const rawName =
      equals === -1 ? token.slice(isLong ? 2 : 1) : token.slice(isLong ? 2 : 1, equals)
    const inlineValue = equals === -1 ? undefined : token.slice(equals + 1)

    const negated = isLong && rawName.startsWith("no-")
    const lookup = negated ? rawName.slice(3) : rawName
    const resolved = isLong ? lookup : (byShort.get(lookup) ?? lookup)
    const name = Object.hasOwn(specs, resolved) ? resolved : toCamelCase(resolved)
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined

    if (spec === undefined) {
      throw new ArgError(
        `Unknown flag "${token}".`,
        suggest(resolved, Object.keys(specs).map(toKebabCase)),
      )
    }

    if (spec.type === "boolean") {
      flags[name] = negated ? false : inlineValue === undefined ? true : inlineValue !== "false"
      index += 1
      continue
    }

    if (negated) {
      throw new ArgError(
        `Flag "--${toKebabCase(name)}" is not a boolean flag and cannot be negated with "--no-".`,
      )
    }

    const value = inlineValue ?? argv[index + 1]
    if (value === undefined || (inlineValue === undefined && value.startsWith("-"))) {
      throw new ArgError(
        `Flag "--${toKebabCase(name)}" needs a value.`,
        `Try --${toKebabCase(name)}=<${spec.placeholder ?? spec.type}>`,
      )
    }

    if (spec.type === "number") {
      const parsed = Number(value)
      if (value.trim() === "" || !Number.isFinite(parsed)) {
        throw new ArgError(`Flag "--${toKebabCase(name)}" expects a number, got "${value}".`)
      }
      flags[name] = parsed
    } else if (spec.type === "enum") {
      if (spec.choices !== undefined && !spec.choices.includes(value)) {
        throw new ArgError(
          `Flag "--${toKebabCase(name)}" expects one of: ${spec.choices.join(", ")} — got "${value}".`,
          suggest(value, spec.choices),
        )
      }
      flags[name] = value
    } else {
      flags[name] = value
    }

    index += inlineValue === undefined ? 2 : 1
  }

  return { positionals, flags, passthrough }
}

/**
 * Converts a kebab-case flag to the camelCase name its spec is declared under.
 *
 * Flags are declared in camelCase because that is how they are read back out of `flags`, but
 * they are typed on the command line in kebab-case. Both spellings resolve to the same spec,
 * so `--dry-run` and `--dryRun` are the same flag.
 */
export function toCamelCase(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_match, char: string) => char.toUpperCase())
}

/** Converts a camelCase flag name to the kebab-case spelling shown in help. */
export function toKebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()
}

/** Suggests the closest known name, when one is close enough to be a typo. */
export function suggest(input: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined
  let bestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const distance = editDistance(input, candidate)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }

  const threshold = Math.max(2, Math.floor(input.length / 3))
  return best !== undefined && bestDistance <= threshold ? `Did you mean "${best}"?` : undefined
}

function editDistance(a: string, b: string): number {
  const rows = a.length + 1
  const columns = b.length + 1
  let previous = Array.from({ length: columns }, (_, index) => index)

  for (let row = 1; row < rows; row += 1) {
    const current = [row]
    for (let column = 1; column < columns; column += 1) {
      const substitution = (previous[column - 1] as number) + (a[row - 1] === b[column - 1] ? 0 : 1)
      const insertion = (current[column - 1] as number) + 1
      const deletion = (previous[column] as number) + 1
      current[column] = Math.min(substitution, insertion, deletion)
    }
    previous = current
  }

  return previous[columns - 1] as number
}
