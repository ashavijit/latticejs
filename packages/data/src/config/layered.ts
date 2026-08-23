import type { ConfigSource } from "@latticejs/core"

/** A named source of configuration values. */
export interface NamedSource {
  readonly name: string
  readonly values: ConfigSource
}

/**
 * Merges sources into one, first match winning.
 *
 * Order is precedence, highest first — the conventional layering is process environment, then
 * a `.env` file, then baked-in defaults, so a deployment can always override a file without
 * editing it.
 *
 * @example
 * ```ts
 * const source = layered([
 *   { name: "env", values: process.env },
 *   { name: "dotenv", values: parseDotenv(await readFile(".env", "utf8")) },
 *   { name: "defaults", values: { PORT: "3000" } },
 * ])
 *
 * const config = AppConfig.load({ source })
 * ```
 */
export function layered(sources: readonly NamedSource[]): ConfigSource {
  const merged: Record<string, string | undefined> = {}

  for (const source of [...sources].reverse()) {
    for (const key of Object.keys(source.values)) {
      const value = source.values[key]
      if (value !== undefined && value !== "") merged[key] = value
    }
  }

  return merged
}

/** Reports which source supplied each key, for `lattice doctor` and startup diagnostics. */
export function provenance(sources: readonly NamedSource[]): Readonly<Record<string, string>> {
  const origin: Record<string, string> = {}

  for (const source of [...sources].reverse()) {
    for (const key of Object.keys(source.values)) {
      const value = source.values[key]
      if (value !== undefined && value !== "") origin[key] = source.name
    }
  }

  return origin
}

/**
 * Parses `.env` file contents.
 *
 * Deliberately small: `KEY=value`, `#` comments, quoted values with escapes, and `export`
 * prefixes. Anything more elaborate belongs in a real secret store, not a file in the repo.
 */
export function parseDotenv(contents: string): ConfigSource {
  const values: Record<string, string> = {}

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === "" || line.startsWith("#")) continue

    const withoutExport = line.startsWith("export ") ? line.slice(7).trim() : line
    const equals = withoutExport.indexOf("=")
    if (equals <= 0) continue

    const key = withoutExport.slice(0, equals).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue

    let value = withoutExport.slice(equals + 1).trim()

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      const quote = value[0]
      value = value.slice(1, -1)
      if (quote === '"') value = value.replaceAll("\\n", "\n").replaceAll('\\"', '"')
    } else {
      const comment = value.indexOf(" #")
      if (comment !== -1) value = value.slice(0, comment).trim()
    }

    values[key] = value
  }

  return values
}
