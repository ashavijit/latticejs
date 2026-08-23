import { type AnySchema, isDto, type JsonSchema } from "@latticejs/data"
import type { RouteContract } from "../contract/route-contract.js"
import type { CompiledRoute } from "../router/router.js"

export interface OpenApiInfo {
  title?: string
  version?: string
  description?: string
}

/** An OpenAPI 3.1 document. Typed loosely on purpose — it is output, not input. */
export interface OpenApiDocument {
  openapi: "3.1.0"
  info: { title: string; version: string; description?: string }
  paths: Record<string, Record<string, unknown>>
  components: { schemas: Record<string, JsonSchema> }
}

const REGISTRY_KEY = Symbol.for("latticejs.openapi.documents")

type Registry = WeakMap<object, OpenApiDocument>

function registry(): Registry {
  const scope = globalThis as { [REGISTRY_KEY]?: Registry }
  scope[REGISTRY_KEY] ??= new WeakMap()
  return scope[REGISTRY_KEY]
}

/**
 * Stores the document keyed by the graph it was derived from.
 *
 * Keyed through a `Symbol.for` global so the CLI — which must not import this package
 * statically — can read the document off a graph produced by the application's own copy of
 * `@latticejs/http`, even when two copies of the package are loaded.
 */
export function storeOpenApiDocument(graph: object, document: OpenApiDocument): void {
  registry().set(graph, document)
}

/** The document derived for a graph, if the http plugin has produced one. */
export function openApiDocument(graph: object): OpenApiDocument | undefined {
  return registry().get(graph)
}

const ERROR_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        requestId: { type: "string" },
        details: { type: "object" },
      },
      required: ["code", "message"],
    },
  },
  required: ["error"],
}

/**
 * Assembles the OpenAPI 3.1 document from the compiled routing table.
 *
 * Nothing here is hand-maintained: paths come from the router, schemas from the same
 * contracts that validate requests at runtime, so the document cannot drift from behaviour.
 */
export function buildOpenApiDocument(
  routes: readonly CompiledRoute[],
  info: OpenApiInfo = {},
): OpenApiDocument {
  const schemas: Record<string, JsonSchema> = { Error: ERROR_SCHEMA }
  const paths: Record<string, Record<string, unknown>> = {}

  const reference = (schema: AnySchema): JsonSchema => {
    if (isDto(schema)) {
      schemas[schema.name] ??= schema.jsonSchema()
      return { $ref: `#/components/schemas/${schema.name}` } as JsonSchema
    }
    return schema.jsonSchema()
  }

  for (const route of routes) {
    if (route.internal) continue

    const contract = route.contract
    const path = route.node.path.replace(/:([A-Za-z0-9_]+)/g, "{$1}")
    const operation: Record<string, unknown> = {
      operationId: operationId(route),
      ...(route.node.controller === undefined ? {} : { tags: [tagOf(route.node.controller)] }),
    }

    const parameters = [
      ...parametersFrom(contract?.params, "path"),
      ...parametersFrom(contract?.query, "query"),
    ]
    if (parameters.length > 0) operation["parameters"] = parameters

    if (contract?.body !== undefined) {
      operation["requestBody"] = {
        required: true,
        content: { "application/json": { schema: reference(contract.body) } },
      }
    }

    const responses: Record<string, unknown> = {
      "200": {
        description: "Success",
        ...(contract?.response === undefined
          ? {}
          : { content: { "application/json": { schema: reference(contract.response) } } }),
      },
    }
    if (contract !== undefined) {
      responses["422"] = {
        description: "Validation failed",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      }
    }
    operation["responses"] = responses

    const entry = paths[path] ?? {}
    entry[route.node.method.toLowerCase()] = operation
    paths[path] = entry
  }

  return {
    openapi: "3.1.0",
    info: {
      title: info.title ?? "LatticeJS application",
      version: info.version ?? "0.0.0",
      ...(info.description === undefined ? {} : { description: info.description }),
    },
    paths,
    components: { schemas },
  }
}

function parametersFrom(schema: AnySchema | undefined, where: "path" | "query"): unknown[] {
  if (schema === undefined) return []

  const shape = (schema as { shape?: Record<string, AnySchema> }).shape
  if (shape === undefined) return []

  return Object.entries(shape).map(([name, field]) => ({
    name,
    in: where,
    required: where === "path" ? true : !field.isOptional,
    schema: field.jsonSchema(),
  }))
}

function operationId(route: CompiledRoute): string {
  const base =
    route.node.controller === undefined
      ? route.node.handler
      : `${tagOf(route.node.controller)}_${route.node.handler}`
  return base.replace(/[^A-Za-z0-9_]/g, "_")
}

function tagOf(controllerId: string): string {
  return controllerId.split("/").pop() ?? controllerId
}
