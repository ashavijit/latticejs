import { type ObjectSchema, object } from "./combinators.js"
import { toOpenApi } from "./json-schema.js"
import type { InferShape, JsonSchema, SafeParseResult, ShapeOf } from "./types.js"

let anonymous = 0

export interface DtoOptions {
  /** Name used in OpenAPI components and in graph output. Defaults to `Anonymous<n>`. */
  name?: string
  /** Rejects undeclared keys instead of dropping them. */
  strict?: boolean
  description?: string
}

/**
 * A named object contract.
 *
 * The unit routes are declared in terms of: one declaration produces the runtime check, the
 * static type, the JSON Schema and the OpenAPI component, so a route's validation and its
 * documentation cannot disagree.
 */
export interface Dto<S extends ShapeOf> extends ObjectSchema<S> {
  readonly name: string
  /** OpenAPI 3.1 schema object, titled with the contract's name. */
  openapi(): JsonSchema
  /** Validates a value coming off the wire. Alias of `parse`, named for symmetry. */
  deserialize(value: unknown): InferShape<S>
  /** Validates without throwing. */
  safeDeserialize(value: unknown): SafeParseResult<InferShape<S>>
}

/**
 * Declares a named contract.
 *
 * @example
 * ```ts
 * const CreateUser = dto({
 *   name: string().min(2),
 *   email: email(),
 *   age: number().int().min(0).optional(),
 * }, { name: "CreateUser" })
 *
 * type CreateUser = Infer<typeof CreateUser>
 *
 * CreateUser.parse(body)
 * CreateUser.openapi()
 * ```
 */
export function dto<const S extends ShapeOf>(shape: S, options: DtoOptions = {}): Dto<S> {
  anonymous += 1
  const name = options.name ?? `Anonymous${anonymous}`

  const base = object(shape, options.strict === true ? { unknownKeys: "strict" } : {})
  const described = options.description === undefined ? base : base.describe(options.description)

  const contract = Object.assign(
    Object.create(Object.getPrototypeOf(base) as object),
    base,
    described,
    {
      name,
      jsonSchema: () => described.jsonSchema(),
      openapi: () => toOpenApi(described.jsonSchema(), name),
      deserialize: (value: unknown) => described.parse(value) as InferShape<S>,
      safeDeserialize: (value: unknown) =>
        described.safeParse(value) as SafeParseResult<InferShape<S>>,
    },
  ) as Dto<S>

  return contract
}

/** Reports whether a value was produced by {@link dto}. */
export function isDto(value: unknown): value is Dto<ShapeOf> {
  return (
    typeof value === "object" &&
    value !== null &&
    "openapi" in value &&
    typeof (value as Dto<ShapeOf>).openapi === "function"
  )
}
