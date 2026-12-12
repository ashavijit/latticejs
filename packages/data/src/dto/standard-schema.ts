import { createSchema } from "./schema.js"
import { INVALID, IssueCode, type JsonSchema, type Schema } from "./types.js"

/** The Standard Schema v1 interface, as implemented by zod, valibot and arktype. */
export interface StandardSchemaV1<Output = unknown> {
  readonly "~standard": {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>
    readonly types?: { readonly output: Output } | undefined
  }
}

export interface StandardResult<Output> {
  readonly value?: Output
  readonly issues?: readonly { readonly message: string; readonly path?: readonly unknown[] }[]
}

/**
 * Adapts any Standard Schema validator into a Lattice contract.
 *
 * Interop over lock-in: an application already invested in zod keeps its schemas and still
 * gets route validation, typed handlers and graph-visible contracts. What it does not get is
 * a generated JSON Schema, because Standard Schema does not expose one — supply `jsonSchema`
 * if the contract needs to appear in OpenAPI.
 *
 * @throws {TypeError} At validation time, if the wrapped validator is asynchronous. The
 * request pipeline validates synchronously, and silently awaiting here would let an invalid
 * body reach a handler.
 *
 * @example
 * ```ts
 * import { z } from "zod"
 * const CreateUser = fromStandardSchema(z.object({ name: z.string().min(2) }))
 * ```
 */
export function fromStandardSchema<Output>(
  standard: StandardSchemaV1<Output>,
  options: { jsonSchema?: JsonSchema } = {},
): Schema<Output> {
  const spec = standard["~standard"]

  return createSchema<Output>({
    kind: `standard:${spec.vendor}`,
    check: (value, context) => {
      const result = spec.validate(value)

      if (isPromiseLike(result)) {
        throw new TypeError(
          `The ${spec.vendor} schema passed to fromStandardSchema() validates asynchronously, which the request pipeline cannot await. Use a synchronous schema, or validate inside the handler.`,
        )
      }

      if (result.issues !== undefined) {
        if (result.issues.length === 0) {
          context.fail(IssueCode.CUSTOM, "Validation failed.")
          return INVALID
        }
        for (const issue of result.issues) {
          const path = (issue.path ?? [])
            .map((segment) =>
              typeof segment === "object" && segment !== null
                ? String((segment as { key: unknown }).key)
                : String(segment),
            )
            .join(".")
          const fullPath =
            context.path === "" ? path : path === "" ? context.path : `${context.path}.${path}`
          context.issues.push({
            path: fullPath,
            code: IssueCode.CUSTOM,
            message: issue.message,
          })
        }
        return INVALID
      }

      return result.value as Output
    },
    jsonSchema: () => options.jsonSchema ?? {},
  })
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  )
}

/** Reports whether a value implements Standard Schema v1. */
export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "~standard" in value &&
    (value as StandardSchemaV1)["~standard"]?.version === 1
  )
}
