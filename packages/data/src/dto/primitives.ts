import { createSchema, typeName } from "./schema.js"
import { INVALID, IssueCode, type JsonSchema, type Schema } from "./types.js"

interface StringRules {
  min?: number
  max?: number
  pattern?: RegExp
  format?: string
  trim?: boolean
  lowercase?: boolean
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
      if (rules.pattern !== undefined && !rules.pattern.test(text)) {
        return context.fail(
          IssueCode.INVALID_FORMAT,
          rules.format === undefined
            ? "Does not match the required pattern."
            : `Must be a valid ${rules.format}.`,
          rules.format === undefined ? {} : { expected: rules.format },
        )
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
  return buildString({ format: "uri" }).refine((value) => {
    try {
      new URL(value)
      return true
    } catch {
      return false
    }
  }, "Must be a valid URL.") as StringSchema
}

interface NumberRules {
  min?: number
  max?: number
  exclusiveMin?: number
  int?: boolean
  multipleOf?: number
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
    check: (value, context) => {
      if (typeof value !== "number" || Number.isNaN(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected a number.", {
          expected: "number",
          received: typeName(value),
        })
      }
      if (!Number.isFinite(value)) {
        return context.fail(IssueCode.INVALID_VALUE, "Must be finite.")
      }
      if (rules.int === true && !Number.isInteger(value)) {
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
    multipleOf: (step: number) => buildNumber({ ...rules, multipleOf: step }),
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
  return createSchema<T>({
    kind: "literal",
    check: (input, context) =>
      input === value
        ? (input as T)
        : context.fail(IssueCode.INVALID_VALUE, `Must be ${JSON.stringify(value)}.`, {
            expected: JSON.stringify(value),
            received: JSON.stringify(input),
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

function isMultiple(value: number, step: number): boolean {
  const ratio = value / step
  return Math.abs(ratio - Math.round(ratio)) < Number.EPSILON * 8
}
