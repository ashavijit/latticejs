import type { Context } from "@latticejs/core"
import type { HttpRequest, RequestShape } from "../http/request.js"
import type { HttpResponse } from "../http/response.js"

/** Identity of the route that matched, as it appears in the Application Graph. */
export interface RouteInfo {
  readonly id: string
  readonly method: string
  readonly pattern: string
  readonly module: string
  readonly controller: string | undefined
  readonly handler: string
}

/**
 * The ambient context for one HTTP request.
 *
 * Everything on the core {@link Context} — correlation ids, logger, container, tenant, abort
 * signal — is present, so a service written against `Context` works unchanged whether it is
 * called from a route, a queue consumer or a workflow step.
 */
export interface HttpContext<S extends RequestShape = RequestShape> extends Context {
  readonly request: HttpRequest<S>
  readonly response: HttpResponse
  /** The matched route, or `undefined` in stages that run before routing. */
  route: RouteInfo | undefined
}

export type { RequestShape }
