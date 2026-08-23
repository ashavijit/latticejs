import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { type EnvField, isEnvField } from "./env.js"

/** A configuration shape: nested plain objects whose leaves are {@link EnvField}s. */
export interface ConfigShape {
  [key: string]: EnvField<unknown> | ConfigShape
}

/** The value type a config shape resolves to. */
export type InferConfig<S> = {
  readonly [K in keyof S]: S[K] extends EnvField<infer T>
    ? T
    : S[K] extends ConfigShape
      ? InferConfig<S[K]>
      : never
}

export interface ConfigSource {
  readonly [key: string]: string | undefined
}

export interface LoadConfigOptions {
  /** Where variables are read from. Defaults to `process.env`. */
  source?: ConfigSource
}

interface Failure {
  readonly path: string
  readonly variable: string
  readonly reason: string
}

/**
 * A configuration definition, resolved once at startup.
 *
 * Nothing in an application reads `process.env` directly: a definition is validated in one
 * pass so a misconfigured deployment fails at boot with every problem listed at once, rather
 * than at the first request that happens to touch the bad value.
 *
 * @example
 * ```ts
 * const AppConfig = defineConfig({
 *   database: {
 *     url: env.url("DATABASE_URL").secret(),
 *     poolSize: env.number("DB_POOL_SIZE").default(10),
 *   },
 *   logLevel: env.enum("LOG_LEVEL", ["debug", "info", "warn"]).default("info"),
 * })
 *
 * const config = AppConfig.load()
 * config.database.poolSize
 * ```
 */
export interface ConfigDefinition<S extends ConfigShape> {
  readonly shape: S
  /**
   * Reads and validates every declared variable.
   *
   * @throws {LatticeError} Listing every invalid or missing variable, not just the first.
   */
  load(options?: LoadConfigOptions): InferConfig<S>
  /** Every declared variable, for generating `.env.example` and doctor output. */
  fields(): readonly { path: string; field: EnvField<unknown> }[]
}

/** Declares a validated, typed configuration shape. */
export function defineConfig<const S extends ConfigShape>(shape: S): ConfigDefinition<S> {
  return {
    shape,

    load(options: LoadConfigOptions = {}): InferConfig<S> {
      const source = options.source ?? (process.env as ConfigSource)
      const failures: Failure[] = []
      const value = walk(shape, source, "", failures)

      if (failures.length > 0) {
        throw new LatticeError(
          LatticeErrorCode.CONFIG_INVALID,
          `Configuration is invalid (${failures.length} problem${failures.length === 1 ? "" : "s"}):\n${failures
            .map((failure) => `  ${failure.variable} (${failure.path}) ${failure.reason}`)
            .join("\n")}`,
          {
            fix: "Set the variables listed above, or give them a `.default(...)` in the config definition. Run `lattice doctor` to see the full expected environment.",
            details: { failures },
          },
        )
      }

      return Object.freeze(value) as InferConfig<S>
    },

    fields(): readonly { path: string; field: EnvField<unknown> }[] {
      const collected: { path: string; field: EnvField<unknown> }[] = []
      collect(shape, "", collected)
      return collected
    },
  }
}

function walk(
  shape: ConfigShape,
  source: ConfigSource,
  prefix: string,
  failures: Failure[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {}

  for (const [key, entry] of Object.entries(shape)) {
    const path = prefix === "" ? key : `${prefix}.${key}`

    if (isEnvField(entry)) {
      const outcome = entry.read(source)
      if (outcome.ok) {
        result[key] = outcome.value
      } else {
        failures.push({ path, variable: entry.name, reason: outcome.reason })
      }
      continue
    }

    result[key] = Object.freeze(walk(entry, source, path, failures))
  }

  return result
}

function collect(
  shape: ConfigShape,
  prefix: string,
  into: { path: string; field: EnvField<unknown> }[],
): void {
  for (const [key, entry] of Object.entries(shape)) {
    const path = prefix === "" ? key : `${prefix}.${key}`
    if (isEnvField(entry)) {
      into.push({ path, field: entry })
    } else {
      collect(entry, path, into)
    }
  }
}
