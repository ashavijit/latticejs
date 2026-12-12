import { createSchema, typeName } from "./schema.js"
import {
  INVALID,
  type Infer,
  type InferShape,
  type Issue,
  IssueCode,
  type JsonSchema,
  type Schema,
  type ShapeOf,
} from "./types.js"

/** What to do with keys the shape does not declare. */
export type UnknownKeys = "strip" | "strict" | "passthrough"

export interface ObjectOptions {
  /**
   * `"strip"` drops undeclared keys, `"strict"` rejects them, `"passthrough"` keeps them.
   *
   * `"strip"` is the default because silently forwarding a client-supplied key into a database
   * write is how mass-assignment bugs happen.
   */
  unknownKeys?: UnknownKeys
}

/** An object contract. */
export interface ObjectSchema<S extends ShapeOf> extends Schema<InferShape<S>> {
  readonly shape: S
  /** Rejects undeclared keys instead of dropping them. */
  strict(): ObjectSchema<S>
  /** Keeps undeclared keys as-is. */
  passthrough(): ObjectSchema<S>
  /** Adds or replaces fields. */
  extend<E extends ShapeOf>(fields: E): ObjectSchema<S & E>
  /** Keeps only the named fields. */
  pick<K extends keyof S>(...keys: readonly K[]): ObjectSchema<Pick<S, K>>
  /** Removes the named fields. */
  omit<K extends keyof S>(...keys: readonly K[]): ObjectSchema<Omit<S, K>>
  /** Makes every field optional. */
  partial(): ObjectSchema<{ [K in keyof S]: Schema<Infer<S[K]> | undefined> }>
}

const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function buildObject<S extends ShapeOf>(shape: S, options: ObjectOptions): ObjectSchema<S> {
  const unknownKeys = options.unknownKeys ?? "strip"
  const entries = Object.entries(shape)

  const base = createSchema<InferShape<S>>({
    kind: "object",
    check: (value, context) => {
      if (!isPlainObject(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected an object.", {
          expected: "object",
          received: typeName(value),
        })
      }

      const input = value
      const result: Record<string, unknown> = {}
      let failed = false

      for (const [key, field] of entries) {
        const raw = Object.hasOwn(input, key) ? input[key] : undefined
        const checked = field.check(raw, context.child(key))
        if (checked === INVALID) {
          failed = true
          continue
        }
        if (checked !== undefined || Object.hasOwn(input, key)) result[key] = checked
      }

      if (unknownKeys !== "strip") {
        for (const key of Object.keys(input)) {
          if (Object.hasOwn(shape, key)) continue
          if (unknownKeys === "strict") {
            context.child(key).fail(IssueCode.UNKNOWN_KEY, `Unexpected key "${key}".`)
            failed = true
          } else if (!PROTO_KEYS.has(key)) {
            result[key] = input[key]
          }
        }
      }

      return failed ? INVALID : (result as InferShape<S>)
    },
    jsonSchema: (): JsonSchema => {
      const properties: Record<string, JsonSchema> = {}
      const required: string[] = []

      for (const [key, field] of entries) {
        properties[key] = field.jsonSchema()
        if (!field.isOptional) required.push(key)
      }

      return {
        type: "object",
        properties,
        ...(required.length === 0 ? {} : { required }),
        additionalProperties: unknownKeys === "passthrough",
      }
    },
    serialize: (value) => {
      const out: Record<string, unknown> = {}
      const input = value as Record<string, unknown>
      for (const [key, field] of entries) {
        if (!Object.hasOwn(input, key)) continue
        const serialized = field.serialize(input[key])
        if (serialized !== undefined) out[key] = serialized
      }
      if (unknownKeys === "passthrough") {
        for (const key of Object.keys(input)) {
          if (!Object.hasOwn(shape, key) && !PROTO_KEYS.has(key)) out[key] = input[key]
        }
      }
      return out
    },
  })

  return Object.assign(base, {
    shape,
    strict: () => buildObject(shape, { unknownKeys: "strict" }),
    passthrough: () => buildObject(shape, { unknownKeys: "passthrough" }),
    extend: <E extends ShapeOf>(fields: E) =>
      buildObject({ ...shape, ...fields } as S & E, options),
    pick: <K extends keyof S>(...keys: readonly K[]) => buildObject(pickKeys(shape, keys), options),
    omit: <K extends keyof S>(...keys: readonly K[]) => buildObject(omitKeys(shape, keys), options),
    partial: () =>
      buildObject(
        Object.fromEntries(
          entries.map(([key, field]) => [key, field.isOptional ? field : field.optional()]),
        ) as {
          [K in keyof S]: Schema<Infer<S[K]> | undefined>
        },
        options,
      ),
  }) as ObjectSchema<S>
}

/** An object with a declared shape. Undeclared keys are dropped unless told otherwise. */
export function object<const S extends ShapeOf>(
  shape: S,
  options: ObjectOptions = {},
): ObjectSchema<S> {
  return buildObject(shape, options)
}

export interface ArrayOptions {
  min?: number
  max?: number
  unique?: boolean
}

/** An array contract. */
export interface ArraySchema<T> extends Schema<readonly T[]> {
  min(count: number): ArraySchema<T>
  max(count: number): ArraySchema<T>
  nonempty(): ArraySchema<T>
  /** Rejects duplicate entries, compared by JSON value. */
  unique(): ArraySchema<T>
}

function buildArray<T>(item: Schema<T>, options: ArrayOptions): ArraySchema<T> {
  const base = createSchema<readonly T[]>({
    kind: "array",
    check: (value, context) => {
      if (!Array.isArray(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected an array.", {
          expected: "array",
          received: typeName(value),
        })
      }
      if (options.min !== undefined && value.length < options.min) {
        return context.fail(IssueCode.TOO_SMALL, `Must have at least ${options.min} item(s).`)
      }
      if (options.max !== undefined && value.length > options.max) {
        return context.fail(IssueCode.TOO_LARGE, `Must have at most ${options.max} item(s).`)
      }

      const result: T[] = []
      let failed = false

      for (let index = 0; index < value.length; index += 1) {
        const checked = item.check(value[index], context.child(index))
        if (checked === INVALID) failed = true
        else result.push(checked)
      }

      if (failed) return INVALID

      if (options.unique === true) {
        const ids = new WeakMap<object, number>()
        const nextId = { value: 0 }
        const seen = new Set(result.map((entry) => uniqueKey(entry, ids, nextId)))
        if (seen.size !== result.length) {
          return context.fail(IssueCode.INVALID_VALUE, "Must not contain duplicates.")
        }
      }

      return result
    },
    jsonSchema: (): JsonSchema => ({
      type: "array",
      items: item.jsonSchema(),
      ...(options.min === undefined ? {} : { minItems: options.min }),
      ...(options.max === undefined ? {} : { maxItems: options.max }),
      ...(options.unique === true ? { uniqueItems: true } : {}),
    }),
    serialize: (value) => value.map((entry) => item.serialize(entry)),
  })

  return Object.assign(base, {
    min: (count: number) => buildArray(item, { ...options, min: count }),
    max: (count: number) => buildArray(item, { ...options, max: count }),
    nonempty: () => buildArray(item, { ...options, min: 1 }),
    unique: () => buildArray(item, { ...options, unique: true }),
  }) as ArraySchema<T>
}

/** An array of one contract. */
export function array<T>(item: Schema<T>): ArraySchema<T> {
  return buildArray(item, {})
}

/**
 * One of several contracts.
 *
 * Reports the issues of whichever branch got furthest rather than every branch's, so the
 * error names the shape the caller probably meant.
 */
export function union<const M extends readonly [Schema<unknown>, ...Schema<unknown>[]]>(
  members: M,
): Schema<Infer<M[number]>> {
  return createSchema<Infer<M[number]>>({
    kind: "union",
    check: (value, context) => {
      let best: readonly Issue[] | undefined

      for (const member of members) {
        const attempt = member.safeParse(value)
        if (attempt.success) return attempt.data as Infer<M[number]>
        if (best === undefined || attempt.issues.length < best.length) best = attempt.issues
      }

      if (best !== undefined && best.length > 0 && best.every((issue) => issue.path !== "")) {
        for (const issue of best) {
          context.issues.push({
            ...issue,
            path: context.path === "" ? issue.path : `${context.path}.${issue.path}`,
          })
        }
        return INVALID
      }

      return context.fail(IssueCode.NO_MATCH, "Does not match any accepted shape.", {
        expected: members.map((member) => member.kind).join(" | "),
        received: typeName(value),
      })
    },
    jsonSchema: () => ({ anyOf: members.map((member) => member.jsonSchema()) }),
  })
}

/** An object with arbitrary keys and one value contract. */
export function record<T>(value: Schema<T>): Schema<Readonly<Record<string, T>>> {
  return createSchema<Readonly<Record<string, T>>>({
    kind: "record",
    check: (input, context) => {
      if (!isPlainObject(input)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected an object.", {
          expected: "object",
          received: typeName(input),
        })
      }

      const result: Record<string, T> = {}
      let failed = false

      for (const [key, entry] of Object.entries(input)) {
        if (PROTO_KEYS.has(key)) continue
        const checked = value.check(entry, context.child(key))
        if (checked === INVALID) failed = true
        else result[key] = checked
      }

      return failed ? INVALID : result
    },
    jsonSchema: () => ({ type: "object", additionalProperties: value.jsonSchema() }),
    serialize: (input) =>
      Object.fromEntries(
        Object.entries(input).map(([key, entry]) => [key, value.serialize(entry)]),
      ),
  })
}

/** A fixed-length array with a contract per position. */
export function tuple<const M extends readonly [Schema<unknown>, ...Schema<unknown>[]]>(
  members: M,
): Schema<{ -readonly [K in keyof M]: Infer<M[K]> }> {
  type Result = { -readonly [K in keyof M]: Infer<M[K]> }

  return createSchema<Result>({
    kind: "tuple",
    check: (value, context) => {
      if (!Array.isArray(value)) {
        return context.fail(IssueCode.INVALID_TYPE, "Expected an array.", {
          expected: "array",
          received: typeName(value),
        })
      }
      if (value.length !== members.length) {
        return context.fail(
          value.length < members.length ? IssueCode.TOO_SMALL : IssueCode.TOO_LARGE,
          `Must have exactly ${members.length} item(s).`,
        )
      }

      const result: unknown[] = []
      let failed = false

      for (let index = 0; index < members.length; index += 1) {
        const checked = (members[index] as Schema<unknown>).check(
          value[index],
          context.child(index),
        )
        if (checked === INVALID) failed = true
        else result.push(checked)
      }

      return failed ? INVALID : (result as Result)
    },
    jsonSchema: () => ({
      type: "array",
      prefixItems: members.map((member) => member.jsonSchema()),
      minItems: members.length,
      maxItems: members.length,
    }),
    serialize: (value) =>
      (value as readonly unknown[]).map((entry, index) =>
        (members[index] as Schema<unknown>).serialize(entry),
      ),
  })
}

/** Defers schema construction, enabling recursive contracts such as trees or JSON values. */
export function lazy<T>(factory: () => Schema<T>): Schema<T> {
  let cached: Schema<T> | undefined
  const resolve = (): Schema<T> => {
    cached ??= factory()
    return cached
  }
  let generatingJsonSchema = false

  return createSchema<T>({
    kind: "lazy",
    check: (value, context) => resolve().check(value, context),
    jsonSchema: () => {
      if (generatingJsonSchema) return {}
      generatingJsonSchema = true
      try {
        return resolve().jsonSchema()
      } finally {
        generatingJsonSchema = false
      }
    },
    serialize: (value) => resolve().serialize(value),
  })
}

function uniqueKey(
  value: unknown,
  ids: WeakMap<object, number>,
  nextId: { value: number },
): string {
  if (typeof value === "bigint") return `bigint:${value}`
  try {
    const json = JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "bigint" ? `__bigint__:${item}` : item,
    )
    return json === undefined ? `other:${String(value)}` : `json:${json}`
  } catch {
    if (typeof value === "object" && value !== null) {
      let id = ids.get(value)
      if (id === undefined) {
        nextId.value += 1
        id = nextId.value
        ids.set(value, id)
      }
      return `ref:${id}`
    }
    return `other:${String(value)}`
  }
}

function pickKeys<S extends ShapeOf, K extends keyof S>(shape: S, keys: readonly K[]): Pick<S, K> {
  const picked: Partial<S> = {}
  for (const key of keys) {
    if (Object.hasOwn(shape, key)) picked[key] = shape[key]
  }
  return picked as Pick<S, K>
}

function omitKeys<S extends ShapeOf, K extends keyof S>(shape: S, keys: readonly K[]): Omit<S, K> {
  const remaining = { ...shape }
  for (const key of keys) delete remaining[key]
  return remaining as Omit<S, K>
}
