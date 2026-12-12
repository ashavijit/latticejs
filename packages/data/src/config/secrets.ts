/**
 * A value that must not be logged, serialized or printed by accident.
 *
 * Reading it is deliberate — `.reveal()` — while every accidental path produces
 * `[redacted]`: string coercion, template interpolation, `JSON.stringify`, `console.log`,
 * and the structured logger. A connection string that leaks into an error report is one of
 * the most common ways credentials escape.
 */
export class Secret<T = string> {
  readonly #value: T
  readonly #label: string

  constructor(value: T, label = "secret") {
    this.#value = value
    this.#label = label
  }

  /** Returns the underlying value. The only way to read it. */
  reveal(): T {
    return this.#value
  }

  /** Always `[redacted]`. */
  toString(): string {
    return REDACTED
  }

  /** Always `[redacted]`, so `JSON.stringify` cannot leak it. */
  toJSON(): string {
    return REDACTED
  }

  /** Always `[redacted]`, so `console.log` and `util.inspect` cannot leak it. */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `Secret(${this.#label}) ${REDACTED}`
  }

  get [Symbol.toStringTag](): string {
    return "Secret"
  }
}

const REDACTED = "[redacted]"

/** Wraps a value so it cannot be logged by accident. */
export function secret<T>(value: T, label?: string): Secret<T> {
  return new Secret(value, label)
}

/** Reports whether a value is a {@link Secret}. */
export function isSecret(value: unknown): value is Secret<unknown> {
  return value instanceof Secret
}

/**
 * Replaces secret-looking values in an arbitrary structure.
 *
 * Used before configuration is printed by `lattice doctor` or attached to an error report.
 * Matches by key name as well as by {@link Secret} wrapper, because a plain string under a
 * key called `password` is just as dangerous.
 */
export function redact<T>(value: T, depth = 6): T {
  return redactValue(value, depth, new WeakSet<object>()) as T
}

const SENSITIVE =
  /(password|secret|token|api[-_]?key|authorization|cookie|credential|private[-_]?key)/i
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/)[^/\s@]*:[^/\s@]+@/gi

function scrubString(value: string): string {
  return value.replace(URL_CREDENTIALS, `$1${REDACTED}@`)
}

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (isSecret(value)) return REDACTED
  if (typeof value === "string") return scrubString(value)
  if (value === null || typeof value !== "object") return value
  if (depth <= 0) return "[REDACTED]"
  if (seen.has(value)) return "[Circular]"

  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => redactValue(entry, depth - 1, seen))
    }

    if (value instanceof Error) {
      const result: Record<string, unknown> = {
        name: value.name,
        message: scrubString(value.message),
      }
      if (value.stack !== undefined) result.stack = scrubString(value.stack)
      if ("cause" in value && value.cause !== undefined) {
        result.cause = redactValue(value.cause, depth - 1, seen)
      }
      for (const [key, entry] of Object.entries(value)) {
        result[key] = SENSITIVE.test(key) ? REDACTED : redactValue(entry, depth - 1, seen)
      }
      return result
    }

    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      result[key] = SENSITIVE.test(key) ? REDACTED : redactValue(entry, depth - 1, seen)
    }
    return result
  } finally {
    seen.delete(value)
  }
}
