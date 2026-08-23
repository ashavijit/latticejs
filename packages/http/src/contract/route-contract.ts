import { type AnySchema, type Issue, isDto, type Schema, ValidationError } from "@latticejs/data"
import type { HttpContext, RequestShape } from "../context/http-context.js"
import type { QueryValue } from "../http/request.js"
import { type NamedStage, named } from "../pipeline/stage.js"

/**
 * The contracts a route declares.
 *
 * Every part is optional; whatever is declared is validated, typed and published to the
 * Application Graph, which is what makes OpenAPI generation fall out of the routing table
 * rather than being maintained alongside it.
 */
export interface RouteContract {
  params?: AnySchema
  query?: AnySchema
  body?: AnySchema
  /** Shapes the response. Undeclared fields are stripped before the body is written. */
  response?: AnySchema
}

/** The request shape a contract produces, for typing the handler's context. */
export type InferContract<C extends RouteContract> = {
  params: C["params"] extends Schema<infer P> ? P : Readonly<Record<string, string>>
  query: C["query"] extends Schema<infer Q> ? Q : Readonly<Record<string, QueryValue>>
  body: C["body"] extends Schema<infer B> ? B : unknown
}

/** A handler context typed by its route's contract. */
export type ContractContext<C extends RouteContract> = HttpContext<
  InferContract<C> extends RequestShape ? InferContract<C> : RequestShape
>

export interface ValidateOptions {
  /**
   * Also validate the response, not just serialize it.
   *
   * Off by default: serialization already strips undeclared fields, and re-validating every
   * response doubles the cost of the hot path to catch a bug that belongs in a test.
   */
  validateResponse?: boolean
}

/**
 * Validates a request against its contract.
 *
 * Params, query and body are checked in one pass and their issues merged into a single
 * {@link ValidationError}, so a caller with three bad fields gets one 422 listing all three
 * rather than three round trips.
 *
 * @throws {ValidationError} 422, with `details.issues` naming every offending path.
 */
export function validate(contract: RouteContract, options: ValidateOptions = {}): NamedStage {
  return named("validate", async (context, next) => {
    const request = context.request as {
      params: unknown
      query: unknown
      body: unknown
    }
    const issues: Issue[] = []

    if (contract.params !== undefined) {
      const result = contract.params.safeParse(request.params)
      if (result.success) request.params = result.data
      else collect(issues, result.issues, "params")
    }

    if (contract.query !== undefined) {
      const result = contract.query.safeParse(request.query)
      if (result.success) request.query = result.data
      else collect(issues, result.issues, "query")
    }

    if (contract.body !== undefined) {
      const result = contract.body.safeParse(request.body)
      if (result.success) request.body = result.data
      else collect(issues, result.issues, "body")
    }

    if (issues.length > 0) throw new ValidationError(issues)

    const result = await next()
    if (contract.response === undefined || result === undefined || result === null) return result

    if (options.validateResponse === true) {
      return contract.response.serialize(contract.response.parse(result))
    }

    // Serialize only what actually satisfies the contract. Serializing a mismatched value —
    // an array through an object contract, say — silently collapses it to {}, which turns a
    // wrong contract into corrupted responses instead of a visible mistake.
    const checked = contract.response.safeParse(result)
    return checked.success ? contract.response.serialize(checked.data) : result
  })
}

/** Names the contracts for the graph, so `lattice routes` can show them. */
export function contractNames(contract: RouteContract): {
  params?: string
  query?: string
  body?: string
  response?: string
} {
  return {
    ...(contract.params === undefined ? {} : { params: schemaName(contract.params) }),
    ...(contract.query === undefined ? {} : { query: schemaName(contract.query) }),
    ...(contract.body === undefined ? {} : { body: schemaName(contract.body) }),
    ...(contract.response === undefined ? {} : { response: schemaName(contract.response) }),
  }
}

function schemaName(schema: AnySchema): string {
  return isDto(schema) ? schema.name : schema.kind
}

function collect(into: Issue[], issues: readonly Issue[], source: string): void {
  for (const issue of issues) {
    into.push({ ...issue, path: issue.path === "" ? source : `${source}.${issue.path}` })
  }
}
