import { createSchema, typeName } from "./schema.js"
import { INVALID, IssueCode, type JsonSchema, type Schema } from "./types.js"

interface StringRules {
  min?: number
  max?: number
  pattern?: RegExp
  format?: string
  trim?: boolean
  lowercase?: boolean
  url?: boolean
}

/** A string contract with chainable constraints. */
export interface StringSchema extends Schema<string> {
  min(length: number): StringSchema
  max(length: number): StringSchema
  length(exact: number): StringSchema
  /** Rejects the empty string. */
  nonempty(): StringSchema
  pattern(regex: RegExp): StringSchema
  /** Trims before validating, so `"  a  "` satisfies `min(1)` and stores `"a"`. */
  trim(): StringSchema
  lowercase(): StringSchema
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/
const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

function buildString(rules: StringRules): StringSchema {
  const base = createSchema<string>({
    kind: "string",
    check: (value, context) => {
      if (typeof value !== "string") {
        return context.fail(IssueCode.INVALID_TYPE, "Expected a string.", {
          expected: "string",
          received: typeName(value),
        })
      }

      let text = rules.trim === true ? value.trim() : value
      if (rules.lowercase === true) text = text.toLowerCase()

      if (rules.min !== undefined && text.length < rules.min) {
        return context.fail(
          IssueCode.TOO_SMALL,
          `Must be at least ${rules.min} character${rules.min === 1 ? "" : "s"}.`,
        )
      }
      if (rules.max !== undefined && text.length > rules.max) {
        return context.fail(
          IssueCode.TOO_LARGE,
          `Must be at most ${rules.max} character${rules.max === 1 ? "" : "s"}.`,
        )
      }
      if (rules.pattern !== undefined) {
        if (rules.pattern.global || rules.pattern.sticky) rules.pattern.lastIndex = 0
        if (!rules.pattern.test(text)) {
          return context.fail(
            IssueCode.INVALID_FORMAT,
            rules.format === undefined
              ? "Does not match the required pattern."
              : `Must be a valid ${rules.format}.`,
            rules.format === undefined ? {} : { expected: rules.format },
          )
        }
      }
      if (rules.url === true) {
        try {
          new URL(text)
        } catch {
          return context.fail(IssueCode.INVALID_FORMAT, "Must be a valid URL.", {
            expected: "uri",
          })
        }
      }

      return text
    },
    jsonSchema: (): JsonSchema => ({
      type: "string",
      ...(rules.min === undefined ? {} : { minLength: rules.min }),
      ...(rules.max === undefined ? {} : { maxLength: rules.max }),
      ...(rules.pattern === undefined ? {} : { pattern: rules.pattern.source }),
      ...(rules.format === undefined ? {} : { format: rules.format }),
    }),
  })

  return Object.assign(base, {
    min: (length: number) => buildString({ ...rules, min: length }),
    max: (length: number) => buildString({ ...rules, max: length }),
    length: (exact: number) => buildString({ ...rules, min: exact, max: exact }),
    nonempty: () => buildString({ ...rules, min: 1 }),
    pattern: (regex: RegExp) => buildString({ ...rules, pattern: regex }),
    trim: () => buildString({ ...rules, trim: true }),
    lowercase: () => buildString({ ...rules, lowercase: true }),
  }) as StringSchema
}

/** A string. */
export function string(): StringSchema {
  return buildString({})
}

/** A UUID, any version. */
export function uuid(): StringSchema {
  return buildString({ pattern: UUID, format: "uuid" })
}

/** An email address. Deliberately permissive — the only real check is delivery. */
export function email(): StringSchema {
  return buildString({ pattern: EMAIL, format: "email", trim: true, lowercase: true })
}

/** An absolute URL. */
export function url(): StringSchema {
  return buildString({ format: "uri", url: true })
}

interface NumberRules {
  min?: number
  max?: number
  exclusiveMin?: number
  int?: boolean
  multipleOf?: number
  coerce?: boolean
}

/** A number contract with chainable constraints. */
export interface NumberSchema extends Schema<number> {
  min(value: number): NumberSchema
  max(value: number): NumberSchema
  int(): NumberSchema
  positive(): NumberSchema
  nonnegative(): NumberSchema
  multipleOf(step: number): NumberSchema
}

function buildNumber(rules: NumberRules): NumberSchema {
  const base = createSchema<number>({
    kind: "number",
    check: (raw, context) => {
      let value: unknown = raw
      if (rules.coerce === true && typeof raw === "string") {
        const trimmed = raw.trim()
        if (trimmed !== "") {
          const parsed = Number(trimmed)
          if (!Number.isNaN(parsed)) value = parsed
        }
      }

      if (typeof value !== "number" || Number.isNaN(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected a number.", {
          expected: "number",
          received: typeName(value),
        })
      }
      if (!Number.isFinite(value)) {
        return context.fail(IssueCode.INVALID_VALUE, "Must be finite.")
      }
      if (rules.int === true && !Number.isSafeInteger(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Must be an integer.", { expected: "integer" })
      }
      if (rules.min !== undefined && value < rules.min) {
        return context.fail(IssueCode.TOO_SMALL, `Must be at least ${rules.min}.`)
      }
      if (rules.exclusiveMin !== undefined && value <= rules.exclusiveMin) {
        return context.fail(IssueCode.TOO_SMALL, `Must be greater than ${rules.exclusiveMin}.`)
      }
      if (rules.max !== undefined && value > rules.max) {
        return context.fail(IssueCode.TOO_LARGE, `Must be at most ${rules.max}.`)
      }
      if (rules.multipleOf !== undefined && !isMultiple(value, rules.multipleOf)) {
        return context.fail(IssueCode.INVALID_VALUE, `Must be a multiple of ${rules.multipleOf}.`)
      }
      return value
    },
    jsonSchema: (): JsonSchema => ({
      type: rules.int === true ? "integer" : "number",
      ...(rules.min === undefined ? {} : { minimum: rules.min }),
      ...(rules.max === undefined ? {} : { maximum: rules.max }),
      ...(rules.exclusiveMin === undefined ? {} : { exclusiveMinimum: rules.exclusiveMin }),
      ...(rules.multipleOf === undefined ? {} : { multipleOf: rules.multipleOf }),
    }),
  })

  return Object.assign(base, {
    min: (value: number) => buildNumber({ ...rules, min: value }),
    max: (value: number) => buildNumber({ ...rules, max: value }),
    int: () => buildNumber({ ...rules, int: true }),
    positive: () => buildNumber({ ...rules, exclusiveMin: 0 }),
    nonnegative: () => buildNumber({ ...rules, min: 0 }),
    multipleOf: (step: number) => {
      if (!(step > 0 && Number.isFinite(step))) {
        throw new RangeError("multipleOf step must be a positive finite number.")
      }
      return buildNumber({ ...rules, multipleOf: step })
    },
  }) as NumberSchema
}

/** A finite number. */
export function number(): NumberSchema {
  return buildNumber({})
}

/** A safe integer. */
export function integer(): NumberSchema {
  return buildNumber({ int: true })
}

/** A boolean. */
export function boolean(): Schema<boolean> {
  return createSchema<boolean>({
    kind: "boolean",
    check: (value, context) =>
      typeof value === "boolean"
        ? value
        : context.fail(IssueCode.INVALID_TYPE, "Expected a boolean.", {
            expected: "boolean",
            received: typeName(value),
          }),
    jsonSchema: () => ({ type: "boolean" }),
  })
}

/**
 * A date.
 *
 * Accepts a `Date` or an ISO-8601 string, and always yields a `Date`. Serializes back to an
 * ISO string, so the wire form is unambiguous regardless of what the client sent.
 */
export function date(): Schema<Date> {
  return createSchema<Date>({
    kind: "date",
    check: (value, context) => {
      if (value instanceof Date) {
        return Number.isNaN(value.getTime())
          ? context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
          : value
      }

      if (typeof value === "string" && ISO_DATE.test(value)) {
        if (!isValidCalendarDate(value)) {
          return context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
        }
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime())
          ? context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
          : parsed
      }

      return context.fail(IssueCode.INVALID_TYPE, "Expected an ISO-8601 date.", {
        expected: "date",
        received: typeName(value),
      })
    },
    jsonSchema: () => ({ type: "string", format: "date-time" }),
    serialize: (value) => value.toISOString(),
  })
}

/** Exactly one value. */
export function literal<const T extends string | number | boolean | null>(value: T): Schema<T> {
  const expected = safeFormat(value)
  return createSchema<T>({
    kind: "literal",
    check: (input, context) =>
      input === value
        ? (input as T)
        : context.fail(IssueCode.INVALID_VALUE, `Must be ${expected}.`, {
            expected,
            received: safeFormat(input),
          }),
    jsonSchema: () => ({ const: value }),
  })
}

/** One of a fixed set of strings. */
export function enums<const V extends readonly [string, ...string[]]>(
  values: V,
): Schema<V[number]> {
  const allowed = new Set<string>(values)
  return createSchema<V[number]>({
    kind: "enum",
    check: (value, context) =>
      typeof value === "string" && allowed.has(value)
        ? (value as V[number])
        : context.fail(IssueCode.INVALID_VALUE, `Must be one of: ${values.join(", ")}.`, {
            expected: values.join(" | "),
            received: typeName(value),
          }),
    jsonSchema: () => ({ type: "string", enum: [...values] }),
  })
}

/** Any value, unvalidated. Use sparingly — it opts out of the contract. */
export function unknown(): Schema<unknown> {
  return createSchema<unknown>({
    kind: "unknown",
    check: (value) => value,
    jsonSchema: () => ({}),
  })
}

/** A value that must be absent. */
export function never(): Schema<never> {
  return createSchema<never>({
    kind: "never",
    check: (_value, context) => {
      context.fail(IssueCode.INVALID_VALUE, "Is not allowed here.")
      return INVALID
    },
    jsonSchema: () => ({ not: {} }) as JsonSchema,
  })
}

/** Coercing validators for query strings, environment variables and form payloads. */
export const coerce: {
  readonly number: () => NumberSchema
  readonly boolean: () => Schema<boolean>
  readonly date: () => Schema<Date>
} = {
  /** Coerces a numeric string (e.g. `"42"`) or number into a finite number. */
  number(): NumberSchema {
    return buildNumber({ coerce: true })
  },

  /** Coerces booleans, `"true"`/`"false"`, `"1"`/`"0"`, `"yes"`/`"no"`, `"on"`/`"off"`, `1`/`0`. */
  boolean(): Schema<boolean> {
    return createSchema<boolean>({
      kind: "boolean",
      check: (value, context) => {
        if (typeof value === "boolean") return value
        if (value === 1) return true
        if (value === 0) return false
        if (typeof value === "string") {
          const normalized = value.trim().toLowerCase()
          if (
            normalized === "true" ||
            normalized === "1" ||
            normalized === "yes" ||
            normalized === "on"
          ) {
            return true
          }
          if (
            normalized === "false" ||
            normalized === "0" ||
            normalized === "no" ||
            normalized === "off"
          ) {
            return false
          }
        }
        return context.fail(IssueCode.INVALID_TYPE, "Expected a boolean.", {
          expected: "boolean",
          received: typeName(value),
        })
      },
      jsonSchema: () => ({ type: "boolean" }),
    })
  },

  /** Coerces a `Date`, ISO-8601 string, or finite epoch millisecond timestamp into a `Date`. */
  date(): Schema<Date> {
    return createSchema<Date>({
      kind: "date",
      check: (value, context) => {
        if (value instanceof Date) {
          return Number.isNaN(value.getTime())
            ? context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
            : value
        }
        if (typeof value === "number" && Number.isFinite(value)) {
          const parsed = new Date(value)
          return Number.isNaN(parsed.getTime())
            ? context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
            : parsed
        }
        if (typeof value === "string") {
          const trimmed = value.trim()
          if (trimmed === "") {
            return context.fail(IssueCode.INVALID_TYPE, "Expected a date.", {
              expected: "date",
              received: typeName(value),
            })
          }
          if (ISO_DATE.test(trimmed) && !isValidCalendarDate(trimmed)) {
            return context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
          }
          const parsed = new Date(trimmed)
          return Number.isNaN(parsed.getTime())
            ? context.fail(IssueCode.INVALID_VALUE, "Is not a valid date.")
            : parsed
        }
        return context.fail(IssueCode.INVALID_TYPE, "Expected a date.", {
          expected: "date",
          received: typeName(value),
        })
      },
      jsonSchema: () => ({ type: "string", format: "date-time" }),
      serialize: (value) => value.toISOString(),
    })
  },
} as const

function isValidCalendarDate(iso: string): boolean {
  const year = Number(iso.slice(0, 4))
  const month = Number(iso.slice(5, 7))
  const day = Number(iso.slice(8, 10))
  const check = new Date(Date.UTC(year, month - 1, day))
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  )
}

function safeFormat(value: unknown): string {
  if (typeof value === "bigint") return `${value}n`
  try {
    const serialized = JSON.stringify(value)
    return serialized === undefined ? String(value) : serialized
  } catch {
    return typeName(value)
  }
}

function isMultiple(value: number, step: number): boolean {
  if (!(step > 0 && Number.isFinite(step))) return false
  const ratio = value / step
  return Math.abs(ratio - Math.round(ratio)) <= Number.EPSILON * Math.max(1, Math.abs(ratio)) * 8
}
