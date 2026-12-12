/** One thing wrong with a value, located by path. */
export interface Issue {
  /** Dotted path from the root, `""` for the root itself. */
  readonly path: string
  /** Stable, machine-readable reason. Part of the wire contract. */
  readonly code: IssueCode
  readonly message: string
  readonly expected?: string
  readonly received?: string
}

export const IssueCode = {
  REQUIRED: "required",
  INVALID_TYPE: "invalid_type",
  TOO_SMALL: "too_small",
  TOO_LARGE: "too_large",
  INVALID_FORMAT: "invalid_format",
  INVALID_VALUE: "invalid_value",
  UNKNOWN_KEY: "unknown_key",
  NO_MATCH: "no_match",
  CUSTOM: "custom",
} as const

export type IssueCode = (typeof IssueCode)[keyof typeof IssueCode]

/** Result of a validation that reports failure instead of throwing. */
export type SafeParseResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly issues: readonly Issue[] }

/**
 * Sentinel returned by an internal check that failed.
 *
 * Distinct from `undefined`, which is a legitimate value for an optional field.
 */
export const INVALID: unique symbol = Symbol.for("latticejs.dto.invalid")
export type Invalid = typeof INVALID

/** Collects issues while a value is walked, so one pass reports every problem. */
export interface CheckContext {
  readonly issues: Issue[]
  readonly path: string
  child(segment: string | number): CheckContext
  fail(code: IssueCode, message: string, extra?: { expected?: string; received?: string }): Invalid
}

/** A JSON Schema fragment, as emitted by {@link Schema.jsonSchema}. */
export interface JsonSchema {
  type?: string | readonly string[]
  format?: string
  enum?: readonly unknown[]
  const?: unknown
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: readonly string[]
  additionalProperties?: boolean | JsonSchema
  anyOf?: readonly JsonSchema[]
  prefixItems?: readonly JsonSchema[]
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  multipleOf?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  pattern?: string
  description?: string
  default?: unknown
  title?: string
  $ref?: string
  not?: JsonSchema
}

/**
 * A runtime contract.
 *
 * One declaration yields the runtime check, the static type, the JSON Schema and the OpenAPI
 * fragment — which is what stops a route's validation, its types and its documentation from
 * drifting apart.
 */
export interface Schema<T> {
  readonly kind: string
  readonly description: string | undefined
  /**
   * Whether a caller may omit the value.
   *
   * True for `optional()` and for `default()` — a defaulted field is supplied by the contract,
   * so requiring it of the client would contradict the schema the client is handed.
   */
  readonly isOptional: boolean

  /**
   * Validates and returns the value.
   *
   * @throws {ValidationError} With every issue found, not just the first.
   */
  parse(value: unknown): T

  /** Validates without throwing. */
  safeParse(value: unknown): SafeParseResult<T>

  /** Reports whether a value satisfies the contract, narrowing it. */
  is(value: unknown): value is T

  /** Converts a validated value to its wire form. */
  serialize(value: T): unknown

  /** JSON Schema (draft 2020-12) for this contract. */
  jsonSchema(): JsonSchema

  /** Allows the value to be absent. */
  optional(): Schema<T | undefined>

  /** Allows the value to be `null`. */
  nullable(): Schema<T | null>

  /** Supplies a value when the input is `undefined`. */
  default(value: T | (() => T)): Schema<T>

  /** Adds a predicate that runs after the base check passes. */
  refine(check: (value: T) => boolean, message: string): Schema<T>

  /** Maps the validated value to another shape. */
  transform<U>(map: (value: T) => U): Schema<U>

  /** Documents the contract for generated schemas. */
  describe(text: string): Schema<T>

  /** Internal: validates into a shared issue list. Not part of the stable surface. */
  readonly check: (value: unknown, context: CheckContext) => T | Invalid

  /** Standard Schema v1 interop handle. */
  readonly "~standard": {
    readonly version: 1
    readonly vendor: "latticejs"
    readonly validate: (value: unknown) =>
      | { readonly value: T }
      | {
          readonly issues: readonly {
            readonly message: string
            readonly path?: readonly (string | number)[]
          }[]
        }
    readonly types?: { readonly input: unknown; readonly output: T } | undefined
  }
}

/**
 * Any schema, whatever it validates to.
 *
 * `Schema<T>` is invariant in `T` — `T` appears in `serialize`, `default` and `refine` as well
 * as in `parse`'s return — so `Schema<string>` is not assignable to `Schema<unknown>`. This is
 * the one place the escape hatch is spelled, so callers never have to reach for it themselves.
 */
// biome-ignore lint/suspicious/noExplicitAny: the invariance above makes any supertype unusable.
export type AnySchema = Schema<any>

/** The static type a schema validates to. */
export type Infer<S> = S extends Schema<infer T> ? T : never

/** A record of schemas, as accepted by `object()` and `dto()`. */
export type ShapeOf = Record<string, Schema<unknown>>

/** The object type a shape validates to, with optional keys made optional. */
export type InferShape<S extends ShapeOf> = Prettify<
  { [K in RequiredKeys<S>]: Infer<S[K]> } & { [K in OptionalKeys<S>]?: Infer<S[K]> }
>

type RequiredKeys<S extends ShapeOf> = {
  [K in keyof S]: undefined extends Infer<S[K]> ? never : K
}[keyof S]

type OptionalKeys<S extends ShapeOf> = {
  [K in keyof S]: undefined extends Infer<S[K]> ? K : never
}[keyof S]

/** Flattens an intersection so editors show one object rather than `A & B`. */
export type Prettify<T> = { [K in keyof T]: T[K] } & {}
