import {
  type ContractContext,
  contractNames,
  type RouteContract,
  validate,
} from "../contract/route-contract.js"
import { HttpMethod } from "../http/method.js"
import type { Handler, NamedStage } from "../pipeline/stage.js"
import { normalizePath } from "../router/path.js"

/** A route declared without decorators. */
export interface RouteSpec {
  readonly method: string
  readonly path: string
  readonly handler: Handler
  readonly stages: readonly NamedStage[]
  readonly name: string
  readonly statusCode: number | undefined
  readonly contracts: Readonly<Record<string, string>>
  readonly contract: RouteContract | undefined
}

export interface RouteSpecOptions {
  /** Stages that run for this route only. */
  stages?: readonly NamedStage[]
  /** Name used in the graph and in traces. Defaults to `METHOD path`. */
  name?: string
  /** Fixed success status. */
  statusCode?: number
}

/**
 * Collects routes declared as plain functions.
 *
 * Produces exactly the same graph nodes as the decorated form, so the two styles compose in
 * one application and neither is second class.
 *
 * @example
 * ```ts
 * export const userRoutes = routes("/users")
 *   .get("/:id", async (ctx) => ctx.container.resolve(UserService).then((s) => s.find(ctx.request.params.id)))
 *   .post("/", async (ctx) => create(ctx.request.body), { stages: [rateLimit({ limit: 5 })] })
 * ```
 */
export class RouteBuilder {
  readonly #prefix: string
  readonly #shared: NamedStage[] = []
  readonly #specs: RouteSpec[] = []

  constructor(prefix = "/") {
    this.#prefix = normalizePath(prefix)
  }

  /** Adds stages that apply to every route declared on this builder. */
  use(...stages: readonly NamedStage[]): this {
    this.#shared.push(...stages)
    return this
  }

  get(path: string, handler: Handler, options?: RouteSpecOptions): this
  get<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  get(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.GET, path, a, b, c)
  }

  post(path: string, handler: Handler, options?: RouteSpecOptions): this
  post<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  post(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.POST, path, a, b, c)
  }

  put(path: string, handler: Handler, options?: RouteSpecOptions): this
  put<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  put(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.PUT, path, a, b, c)
  }

  patch(path: string, handler: Handler, options?: RouteSpecOptions): this
  patch<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  patch(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.PATCH, path, a, b, c)
  }

  delete(path: string, handler: Handler, options?: RouteSpecOptions): this
  delete<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  delete(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.DELETE, path, a, b, c)
  }

  head(path: string, handler: Handler, options?: RouteSpecOptions): this
  head<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  head(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.HEAD, path, a, b, c)
  }

  options(path: string, handler: Handler, options?: RouteSpecOptions): this
  options<const C extends RouteContract>(
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  options(path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(HttpMethod.OPTIONS, path, a, b, c)
  }

  /** Adds a route for any method, with or without a contract. */
  route(method: string, path: string, handler: Handler, options?: RouteSpecOptions): this
  route<const C extends RouteContract>(
    method: string,
    path: string,
    contract: C,
    handler: (context: ContractContext<C>) => unknown,
    options?: RouteSpecOptions,
  ): this
  route(method: string, path: string, a: unknown, b?: unknown, c?: RouteSpecOptions): this {
    return this.#declare(method, path, a, b, c)
  }

  #declare(
    method: string,
    path: string,
    a: unknown,
    b: unknown,
    c: RouteSpecOptions | undefined,
  ): this {
    const hasContract = typeof a === "object" && a !== null
    const contract = hasContract ? (a as RouteContract) : undefined
    const handler = (hasContract ? b : a) as Handler
    const options = (hasContract ? c : (b as RouteSpecOptions | undefined)) ?? {}
    const full = joinPrefix(this.#prefix, path)

    this.#specs.push({
      method: method.toUpperCase(),
      path: full,
      handler,
      stages: [
        ...this.#shared,
        ...(contract === undefined ? [] : [validate(contract)]),
        ...(options.stages ?? []),
      ],
      name: options.name ?? `${method.toUpperCase()} ${full}`,
      statusCode: options.statusCode,
      contracts: contract === undefined ? {} : contractNames(contract),
      contract,
    })

    return this
  }

  /** Everything declared so far. */
  specs(): readonly RouteSpec[] {
    return this.#specs
  }
}

/** Starts a functional route group. */
export function routes(prefix = "/"): RouteBuilder {
  return new RouteBuilder(prefix)
}

function joinPrefix(prefix: string, path: string): string {
  if (prefix === "/") return normalizePath(path)
  if (path === "/" || path === "") return normalizePath(prefix)
  const sep = path.startsWith("/") ? "" : "/"
  return normalizePath(`${prefix}${sep}${path}`)
}
