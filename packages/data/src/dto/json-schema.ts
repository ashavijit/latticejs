import type { JsonSchema } from "./types.js"

/**
 * Widens a schema to also accept `null`.
 *
 * JSON Schema 2020-12 and OpenAPI 3.1 express nullability as a type union, not the `nullable`
 * keyword that OpenAPI 3.0 used — emitting the modern form means the output feeds a validator
 * or a code generator without a translation step.
 */
export function withNull(schema: JsonSchema): JsonSchema {
  if (schema.type === undefined) {
    return schema.anyOf === undefined
      ? { anyOf: [schema, { type: "null" }] }
      : { ...schema, anyOf: [...schema.anyOf, { type: "null" }] }
  }

  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  return types.includes("null") ? schema : { ...schema, type: [...types, "null"] }
}

/** Identifier and schema for a contract hoisted into a components section. */
export interface NamedSchema {
  readonly name: string
  readonly schema: JsonSchema
}

/**
 * Renders a schema as an OpenAPI 3.1 fragment.
 *
 * 3.1 aligns with JSON Schema 2020-12, so this is a rename rather than a conversion — which
 * is the point of emitting the modern dialect in the first place.
 */
export function toOpenApi(schema: JsonSchema, title?: string): JsonSchema {
  return title === undefined ? schema : { title, ...schema }
}

/** Builds a `$ref` to a component schema. */
export function componentRef(name: string): JsonSchema {
  return { $ref: `#/components/schemas/${name}` } as JsonSchema
}
