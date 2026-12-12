import { ValidationError } from "./errors.js"
import { withNull } from "./json-schema.js"
import {
  type CheckContext,
  INVALID,
  type Invalid,
  type Issue,
  IssueCode,
  type JsonSchema,
  type SafeParseResult,
  type Schema,
} from "./types.js"

/** Everything a schema needs beyond its check function. */
export interface SchemaDefinition<T> {
  kind: string
  check: (value: unknown, context: CheckContext) => T | Invalid
  jsonSchema: () => JsonSchema
  serialize?: (value: T) => unknown
  description?: string | undefined
  isOptional?: boolean
}

function createContext(path: string, issues: Issue[]): CheckContext {
  return {
    issues,
    path,
    child(segment) {
      const next =
        typeof segment === "number"
          ? `${path}[${segment}]`
          : path === ""
            ? segment
            : `${path}.${segment}`
      return createContext(next, issues)
    },
    fail(code, message, extra = {}) {
      issues.push({
        path,
        code,
        message,
        ...(extra.expected === undefined ? {} : { expected: extra.expected }),
        ...(extra.received === undefined ? {} : { received: extra.received }),
      })
      return INVALID
    },
  }
}

/**
 * Builds a schema from a check function.
 *
 * Every combinator and primitive goes through here, so `optional()`, `default()`, `refine()`
 * and `transform()` behave identically everywhere rather than being reimplemented per type.
 */
export function createSchema<T>(definition: SchemaDefinition<T>): Schema<T> {
  const serialize = definition.serialize ?? ((value: T) => value as unknown)

  const schema: Schema<T> = {
    kind: definition.kind,
    description: definition.description,
    isOptional: definition.isOptional ?? false,
    check: definition.check,

    parse(value: unknown): T {
      const result = schema.safeParse(value)
      if (result.success) return result.data
      throw new ValidationError(result.issues)
    },

    safeParse(value: unknown): SafeParseResult<T> {
      const issues: Issue[] = []
      const data = definition.check(value, createContext("", issues))
      if (data === INVALID || issues.length > 0) return { success: false, issues }
      return { success: true, data }
    },

    is(value: unknown): value is T {
      return schema.safeParse(value).success
    },

    serialize(value: T): unknown {
      return serialize(value)
    },

    jsonSchema(): JsonSchema {
      const base = definition.jsonSchema()
      return definition.description === undefined
        ? base
        : { ...base, description: definition.description }
    },

    optional(): Schema<T | undefined> {
      return createSchema<T | undefined>({
        kind: `${definition.kind}?`,
        check: (value, context) =>
          value === undefined ? undefined : definition.check(value, context),
        jsonSchema: () => schema.jsonSchema(),
        serialize: (value) => (value === undefined ? undefined : serialize(value as T)),
        description: definition.description,
        isOptional: true,
      })
    },

    nullable(): Schema<T | null> {
      return createSchema<T | null>({
        kind: `${definition.kind}|null`,
        check: (value, context) => (value === null ? null : definition.check(value, context)),
        jsonSchema: () => withNull(schema.jsonSchema()),
        serialize: (value) => (value === null ? null : serialize(value as T)),
        description: definition.description,
        isOptional: definition.isOptional ?? false,
      })
    },

    default(fallback: T | (() => T)): Schema<T> {
      const produce = (): T => {
        if (typeof fallback === "function") return (fallback as () => T)()
        if (typeof fallback === "object" && fallback !== null) {
          try {
            return structuredClone(fallback)
          } catch {
            return fallback
          }
        }
        return fallback
      }
      return createSchema<T>({
        kind: definition.kind,
        check: (value, context) =>
          value === undefined ? produce() : definition.check(value, context),
        jsonSchema: () => ({ ...schema.jsonSchema(), default: produce() as unknown }),
        serialize,
        description: definition.description,
        isOptional: true,
      })
    },

    refine(predicate: (value: T) => boolean, message: string): Schema<T> {
      return createSchema<T>({
        kind: definition.kind,
        check: (value, context) => {
          const checked = definition.check(value, context)
          if (checked === INVALID) return INVALID
          return predicate(checked) ? checked : context.fail(IssueCode.CUSTOM, message)
        },
        jsonSchema: () => schema.jsonSchema(),
        serialize,
        description: definition.description,
        isOptional: definition.isOptional ?? false,
      })
    },

    transform<U>(map: (value: T) => U): Schema<U> {
      return createSchema<U>({
        kind: `${definition.kind}->transformed`,
        check: (value, context) => {
          const checked = definition.check(value, context)
          return checked === INVALID ? INVALID : map(checked)
        },
        jsonSchema: () => schema.jsonSchema(),
        description: definition.description,
        isOptional: definition.isOptional ?? false,
      })
    },

    describe(text: string): Schema<T> {
      return createSchema<T>({
        kind: definition.kind,
        check: definition.check,
        jsonSchema: definition.jsonSchema,
        serialize,
        description: text,
        isOptional: definition.isOptional ?? false,
      })
    },

    "~standard": {
      version: 1,
      vendor: "latticejs",
      validate(value: unknown) {
        const result = schema.safeParse(value)
        if (result.success) return { value: result.data }
        return {
          issues: result.issues.map((issue) => ({
            message: issue.message,
            ...(issue.path === "" ? {} : { path: parseIssuePath(issue.path) }),
          })),
        }
      },
    },
  }

  return schema
}

function parseIssuePath(path: string): readonly (string | number)[] {
  const segments: (string | number)[] = []
  for (const part of path.split(".")) {
    const match = part.match(/^([^[]*)(\[.*\])?$/)
    if (match === null) {
      segments.push(part)
      continue
    }
    const [, head, brackets] = match
    if (head !== undefined && head !== "") segments.push(head)
    if (brackets !== undefined) {
      for (const indexMatch of brackets.matchAll(/\[(\d+)\]/g)) {
        segments.push(Number(indexMatch[1]))
      }
    }
  }
  return segments
}

/** Reports the runtime type of a value in the words used by issue messages. */
export function typeName(value: unknown): string {
  if (value === null) return "null"
  if (typeof value === "number" && Number.isNaN(value)) return "NaN"
  if (Array.isArray(value)) return "array"
  if (value instanceof Date) return "date"
  return typeof value
}
