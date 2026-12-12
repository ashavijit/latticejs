import type { ConditionSelector } from "../di/provider.js"

const FIELD_BRAND: unique symbol = Symbol.for("latticejs.env-field")

export type EnvFieldKind = "string" | "number" | "boolean" | "enum" | "url" | "port"

interface FieldState<T> {
  readonly kind: EnvFieldKind
  readonly name: string
  readonly coerce: (raw: string, display: string) => T | ParseFailure
  readonly fallback: { present: boolean; value: T | undefined }
  readonly optional: boolean
  readonly secret: boolean
  readonly description: string | undefined
  readonly allowed: readonly string[] | undefined
}

interface ParseFailure {
  readonly invalid: string
}

/** Outcome of reading one environment variable. */
export type EnvResult<T> = { ok: true; value: T } | { ok: false; reason: string }

/**
 * A single declared environment variable.
 *
 * Fields are immutable: every modifier returns a new field, so a shared base declaration can
 * be specialised per environment without mutating it.
 */
export interface EnvField<T> {
  readonly [FIELD_BRAND]: true
  readonly name: string
  readonly kind: EnvFieldKind
  readonly isSecret: boolean
  readonly description: string | undefined
  /** Supplies a value when the variable is absent. */
  default(value: T): EnvField<T>
  /** Allows the variable to be absent, widening the type with `undefined`. */
  optional(): EnvField<T | undefined>
  /** Marks the value for redaction in logs, errors and `lattice doctor` output. */
  secret(): EnvField<T>
  /** Documents the variable for generated `.env.example` files. */
  describe(text: string): EnvField<T>
  /** Reads and coerces the value from a source. */
  read(source: Readonly<Record<string, string | undefined>>): EnvResult<T>
}

function isFailure(value: unknown): value is ParseFailure {
  return typeof value === "object" && value !== null && "invalid" in value
}

function createField<T>(state: FieldState<T>): EnvField<T> {
  const field: EnvField<T> = {
    [FIELD_BRAND]: true,
    name: state.name,
    kind: state.kind,
    isSecret: state.secret,
    description: state.description,
    default: (value) => createField({ ...state, fallback: { present: true, value } }),
    optional: () => createField({ ...state, optional: true }) as unknown as EnvField<T | undefined>,
    secret: () => createField({ ...state, secret: true }),
    describe: (text) => createField({ ...state, description: text }),
    read: (source) => {
      const raw = source[state.name]

      if (raw === undefined || raw === "") {
        if (state.fallback.present) return { ok: true, value: state.fallback.value as T }
        if (state.optional) return { ok: true, value: undefined as T }
        return { ok: false, reason: "is required but not set" }
      }

      const coerced = state.coerce(raw, state.secret ? "[REDACTED]" : raw)
      if (isFailure(coerced)) return { ok: false, reason: coerced.invalid }
      return { ok: true, value: coerced }
    },
  }

  return field
}

/** Reports whether a value is an {@link EnvField}. */
export function isEnvField(value: unknown): value is EnvField<unknown> {
  return typeof value === "object" && value !== null && FIELD_BRAND in value
}

const TRUE = new Set(["1", "true", "yes", "on"])
const FALSE = new Set(["0", "false", "no", "off"])

interface EnvBuilder {
  /**
   * Reads a variable lazily, for use as a conditional provider selector.
   *
   * @example
   * ```ts
   * { provide: PaymentProvider, when: env("PAYMENT_PROVIDER"), cases: { stripe, razorpay } }
   * ```
   */
  (name: string): ConditionSelector
  string(name: string): EnvField<string>
  number(name: string): EnvField<number>
  boolean(name: string): EnvField<boolean>
  port(name: string): EnvField<number>
  url(name: string): EnvField<string>
  enum<const V extends readonly string[]>(name: string, values: V): EnvField<V[number]>
}

const base = (name: string): ConditionSelector => {
  return () => process.env[name]
}

/**
 * Declares environment-backed configuration, and selects conditional providers.
 *
 * `env("NAME")` returns a selector for `when:`; `env.string("NAME")` and friends return typed
 * fields for {@link defineConfig}.
 */
export const env: EnvBuilder = Object.assign(base, {
  string(name: string): EnvField<string> {
    return createField<string>({
      kind: "string",
      name,
      coerce: (raw) => raw,
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: undefined,
    })
  },

  number(name: string): EnvField<number> {
    return createField<number>({
      kind: "number",
      name,
      coerce: (raw, display) => {
        if (raw.trim() === "") return { invalid: `must be a number, got "${display}"` }
        const parsed = Number(raw)
        return Number.isFinite(parsed) ? parsed : { invalid: `must be a number, got "${display}"` }
      },
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: undefined,
    })
  },

  boolean(name: string): EnvField<boolean> {
    return createField<boolean>({
      kind: "boolean",
      name,
      coerce: (raw, display) => {
        const normalized = raw.toLowerCase()
        if (TRUE.has(normalized)) return true
        if (FALSE.has(normalized)) return false
        return { invalid: `must be one of true/false/1/0/yes/no/on/off, got "${display}"` }
      },
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: undefined,
    })
  },

  port(name: string): EnvField<number> {
    return createField<number>({
      kind: "port",
      name,
      coerce: (raw, display) => {
        if (raw.trim() === "") {
          return { invalid: `must be a port between 0 and 65535, got "${display}"` }
        }
        const parsed = Number(raw)
        return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535
          ? parsed
          : { invalid: `must be a port between 0 and 65535, got "${display}"` }
      },
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: undefined,
    })
  },

  url(name: string): EnvField<string> {
    return createField<string>({
      kind: "url",
      name,
      coerce: (raw, display) => {
        try {
          new URL(raw)
          return raw
        } catch {
          return { invalid: `must be a valid URL, got "${display}"` }
        }
      },
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: undefined,
    })
  },

  enum<const V extends readonly string[]>(name: string, values: V): EnvField<V[number]> {
    return createField<V[number]>({
      kind: "enum",
      name,
      coerce: (raw, display) =>
        values.includes(raw)
          ? (raw as V[number])
          : { invalid: `must be one of ${values.join(", ")}, got "${display}"` },
      fallback: { present: false, value: undefined },
      optional: false,
      secret: false,
      description: undefined,
      allowed: values,
    })
  },
})
