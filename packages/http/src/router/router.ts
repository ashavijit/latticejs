import { type RouteNode, routeId } from "@latticejs/core"
import type { HttpContext, RouteInfo } from "../context/http-context.js"
import type { RouteContract } from "../contract/route-contract.js"
import { MethodNotAllowed, NotFound } from "../errors/http-errors.js"
import { compose, type Handler, type NamedStage } from "../pipeline/stage.js"
import { normalizePath } from "./path.js"
import { RadixTree, type RouteMatch } from "./radix-tree.js"

export interface RouteDefinition {
  readonly method: string
  readonly path: string
  readonly handler: Handler
  /** Stages that run only for this route, after the application-wide ones. */
  readonly stages?: readonly NamedStage[]
  /** Graph id of the module that owns the route. */
  readonly module: string
  /** Graph id of the controller, when the route came from one. */
  readonly controller?: string | undefined
  /** Method or function name, used in the graph and in traces. */
  readonly handlerName: string
  /** Contract names for params, query, body and response. */
  readonly contracts?: RouteNode["contracts"]
  /** The live contract objects, for OpenAPI generation. Not serialized into the graph. */
  readonly contract?: RouteContract | undefined
  /** Fixed success status declared via `@HttpCode` or functional options. */
  readonly statusCode?: number | undefined
  /** Framework plumbing (health probes, the spec itself) — excluded from OpenAPI. */
  readonly internal?: boolean
}

/** A route with its pipeline already folded into a single callable. */
export interface CompiledRoute {
  readonly info: RouteInfo
  readonly node: RouteNode
  readonly run: Handler
  readonly stageNames: readonly string[]
  readonly contract: RouteContract | undefined
  readonly statusCode: number | undefined
  readonly internal: boolean
}

/**
 * The application's routing table.
 *
 * Routes are registered at bootstrap, compiled once, and matched through a radix tree. The
 * table also produces the {@link RouteNode}s the Application Graph is built from, so
 * `lattice routes` and the OpenAPI generator read exactly what the runtime will serve.
 *
 * Application-wide stages wrap the match itself rather than sitting inside each route, so a
 * request that matches nothing still passes through them. That is what lets `cors()` answer a
 * preflight for a path with no `OPTIONS` handler, and what puts security headers and an access
 * log line on a 404.
 */
export class Router {
  readonly #tree = new RadixTree<CompiledRoute>()
  readonly #global: NamedStage[] = []
  readonly #definitions: RouteDefinition[] = []
  #dispatch: Handler | undefined
  #compiled = false

  /** Number of registered routes. */
  get size(): number {
    return this.#tree.size
  }

  /**
   * Adds a stage that runs for every route.
   *
   * Order is registration order, outermost first, so `requestId()` registered before
   * `rateLimit()` means the rejection is still logged with a correlation id.
   */
  use(...stages: readonly NamedStage[]): this {
    this.#assertMutable()
    this.#global.push(...stages)
    return this
  }

  /** Registers a route. Compilation is deferred until {@link Router.compile}. */
  add(definition: RouteDefinition): this {
    this.#assertMutable()
    this.#definitions.push(definition)
    return this
  }

  /**
   * Folds every route's pipeline and builds the tree.
   *
   * @throws {LatticeError} On a route conflict, naming both patterns.
   */
  compile(): readonly CompiledRoute[] {
    this.#assertMutable()
    this.#compiled = true

    const compiled: CompiledRoute[] = []

    for (const definition of this.#definitions) {
      const pattern = normalizePath(definition.path)
      const method = definition.method.toUpperCase()
      const info: RouteInfo = {
        id: routeId(method, pattern),
        method,
        pattern,
        module: definition.module,
        controller: definition.controller,
        handler: definition.handlerName,
      }

      const route: CompiledRoute = {
        info,
        node: {
          id: info.id,
          method,
          path: pattern,
          module: definition.module,
          controller: definition.controller,
          handler: definition.handlerName,
          contracts: definition.contracts ?? {},
        },
        run: compose(definition.stages ?? [], definition.handler),
        stageNames: [...this.#global, ...(definition.stages ?? [])].map((entry) => entry.name),
        contract: definition.contract,
        statusCode: definition.statusCode,
        internal: definition.internal === true,
      }

      this.#tree.add(method, pattern, route)
      compiled.push(route)
    }

    this.#dispatch = compose(this.#global, (context) => this.#runMatched(context))
    return compiled
  }

  /**
   * Runs one request through the application-wide stages and then the matched route.
   *
   * @throws {NotFound} When no route claims the path.
   * @throws {MethodNotAllowed} When the path exists under other methods.
   */
  dispatch(context: HttpContext): unknown {
    const run = this.#dispatch
    if (run === undefined) {
      throw new Error("Router.dispatch() was called before compile().")
    }
    return run(context)
  }

  /** Matches a request. Falls back from HEAD to GET when no explicit HEAD route exists. */
  find(method: string, path: string): RouteMatch<CompiledRoute> | undefined {
    const normalizedMethod = method.toUpperCase()
    const exact = this.#tree.find(normalizedMethod, path)
    if (exact !== undefined) return exact
    if (normalizedMethod === "HEAD") return this.#tree.find("GET", path)
    return undefined
  }

  /** Methods registered for a path, for telling a 404 from a 405. */
  allowedMethods(path: string): readonly string[] {
    return this.#tree.allowedMethods(path)
  }

  /** Graph nodes for every registered route. */
  nodes(): readonly RouteNode[] {
    return this.#tree.records().map((record) => record.value.node)
  }

  #runMatched(context: HttpContext): unknown {
    const { request } = context
    const match = this.find(request.method, request.path)

    if (match === undefined) {
      const allowed = this.allowedMethods(request.path)
      throw allowed.length === 0
        ? new NotFound(`No route matches ${request.method} ${request.path}.`)
        : new MethodNotAllowed(allowed)
    }

    request.params = match.params
    context.route = match.record.value.info
    return match.record.value.run(context)
  }

  #assertMutable(): void {
    if (!this.#compiled) return
    throw new Error("The router is compiled and frozen; routes must be registered at bootstrap.")
  }
}
