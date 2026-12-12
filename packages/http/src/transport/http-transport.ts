import {
  type ApplicationGraph,
  type Container,
  createContext,
  type Logger,
  runInContext,
  type ScopeState,
  type Tenant,
  type TenantRegistry,
  type TenantResolver,
  type TenantScopeManager,
  type Transport,
  type TransportAddress,
} from "@latticejs/core"
import type { HttpAdapter } from "../adapter/adapter.js"
import type { HttpContext, RouteInfo } from "../context/http-context.js"
import { NotFound, toErrorResponse } from "../errors/http-errors.js"
import type { HttpRequest } from "../http/request.js"
import type { HttpResponse } from "../http/response.js"
import { defaultSuccessStatus, isBodyless } from "../http/status.js"
import { ABORT_CONTROLLER, COMPRESSION_POLICY, ETAG_POLICY } from "../internal/keys.js"
import {
  type CompressionPolicy,
  compressAsync,
  negotiateEncoding,
} from "../middleware/compression.js"
import { computeEtag, type EtagPolicy, matchesEtag } from "../middleware/etag.js"
import { type RequestIdOptions, readCorrelation } from "../middleware/request-id.js"
import type { Router } from "../router/router.js"

export interface TenancyBinding {
  readonly resolver: TenantResolver
  readonly registry: TenantRegistry
  readonly scopes: TenantScopeManager
  readonly required: boolean
  readonly fallback: Tenant | undefined
}

export interface HttpTransportOptions {
  port: number
  host: string
  adapter: HttpAdapter
  router: Router
  container: Container
  logger: Logger
  graph: ApplicationGraph
  tenancy?: TenancyBinding | undefined
  /** How long in-flight requests get to finish during shutdown. */
  shutdownGraceMs?: number
  /** Response header to echo the request id on, or `false` to disable. */
  echoRequestId?: string | false
  /** Inbound request id options (`trustInbound`, `header`), or `false` to ignore inbound ids. */
  requestId?: RequestIdOptions | false
  /**
   * Publish the abort controller into `ctx.state` for the timeout stage.
   *
   * Off unless a stage needs it: the publish is what forces the lazy state map into
   * existence on every request.
   */
  exposeAbortController?: boolean
}

/**
 * Serves the compiled routing table over an adapter.
 *
 * One request is one pass: resolve the tenant, open a request scope, build the context, match
 * the route, run its pre-composed pipeline, serialize whatever came back. Every scope opened
 * here is closed in a `finally`, so a throwing handler cannot leak a database connection.
 */
export class HttpTransport implements Transport {
  readonly name = "http"
  port: number
  host: string
  readonly #options: HttpTransportOptions
  readonly #adapter: HttpAdapter
  readonly #router: Router
  readonly #logger: Logger
  #inFlight = 0
  #draining = false

  constructor(options: HttpTransportOptions) {
    this.#options = options
    this.#adapter = options.adapter
    this.#router = options.router
    this.#logger = options.logger
    this.port = options.port
    this.host = options.host
    this.#adapter.bind((request, response) => this.#handle(request, response))
  }

  /** Routes registered on this transport, as they appear in the graph. */
  get routeCount(): number {
    return this.#router.size
  }

  async listen(): Promise<TransportAddress> {
    return this.#adapter.listen({ port: this.port, host: this.host })
  }

  /** Requests currently being served. */
  get inFlight(): number {
    return this.#inFlight
  }

  /**
   * Stops accepting connections, waits for in-flight requests, then closes the server.
   *
   * The wait is bounded: past the grace period the remaining requests are abandoned and the
   * sockets destroyed, because a deploy that hangs forever on one stuck handler is worse
   * than a few dropped responses.
   */
  async close(): Promise<void> {
    this.#draining = true
    const graceMs = this.#options.shutdownGraceMs ?? 10_000
    const deadline = Date.now() + graceMs

    // Stop accepting new connections first, then wait for in-flight requests to finish.
    const closing = this.#adapter.close(graceMs)

    while (this.#inFlight > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    if (this.#inFlight > 0) {
      this.#logger.warn("Shutting down with requests still in flight", {
        inFlight: this.#inFlight,
        graceMs,
      })
    }

    await closing
  }

  async #handle(request: HttpRequest, response: HttpResponse): Promise<void> {
    this.#inFlight += 1
    // Lazy: the controller and its link to the client-disconnect signal are only built if
    // something actually reads ctx.signal — for most handlers, nothing does. The timeout
    // stage needs the controller itself, so exposeAbortController forces it eagerly.
    let controller: AbortController | undefined
    const signalSource = (): AbortSignal => {
      if (controller === undefined) {
        controller = new AbortController()
        linkClientAbort(request.signal, controller)
      }
      return controller.signal
    }
    let scope: ScopeState | undefined
    let releaseTenant: (() => void) | undefined

    try {
      const tenant =
        this.#options.tenancy === undefined ? undefined : await this.#resolveTenant(request)
      const container = this.#options.container
      let scopeSource: ScopeState | (() => ScopeState)

      if (tenant !== undefined && this.#options.tenancy !== undefined) {
        const lease = this.#options.tenancy.scopes.acquire(tenant)
        releaseTenant = () => lease.release()
        scope = container.createRequestScope(lease.scope)
        scopeSource = scope
      } else {
        // Lazy: the scope's maps are only built if the request actually resolves a
        // request-scoped provider.
        scopeSource = () => {
          scope ??= container.createRequestScope()
          return scope
        }
      }

      const correlationOptions: RequestIdOptions =
        this.#options.requestId === false
          ? { trustInbound: false }
          : (this.#options.requestId ?? {})
      const correlation = readCorrelation(request.headers, correlationOptions)
      const base = createContext({
        container,
        scope: scopeSource,
        logger: this.#logger,
        ...(correlation === undefined ? {} : { correlation }),
        signal: signalSource,
        ...(tenant === undefined ? {} : { tenant }),
      })

      const context = base as HttpContext & {
        request: HttpRequest
        response: HttpResponse
        route: RouteInfo | undefined
      }
      context.request = request
      context.response = response
      context.route = undefined

      if (this.#options.exposeAbortController === true) {
        signalSource()
        context.state.set(ABORT_CONTROLLER, controller)
      }

      const echo = this.#options.echoRequestId
      if (echo !== false) response.header(echo ?? "x-request-id", context.requestId)

      if (this.#draining) response.header("connection", "close")

      await runInContext(context, () => this.#dispatch(context))
    } catch (error) {
      await this.#fail(request, response, error, undefined)
    } finally {
      try {
        releaseTenant?.()
        if (scope !== undefined) await this.#options.container.closeScope(scope)
      } finally {
        // Deliberately no abort() here: the signal fires for timeouts and client disconnects,
        // not for ordinary completion. Aborting on every request constructs a DOMException and
        // dispatches an event each time — measured at ~8% of the entire request budget.
        this.#inFlight -= 1
      }
    }
  }

  #dispatch(context: HttpContext): Promise<void> | void {
    // Promise-chained rather than async/await: this sits on every request, and each
    // avoided async frame is a couple of microtask hops the raw baseline never pays.
    // The router's sync fast path is preserved — a promise is only entered if one exists.
    try {
      const result = this.#router.dispatch(context)

      if (isPromiseLike(result)) {
        return Promise.resolve(result)
          .then((value) => (context.response.sent ? undefined : this.#write(context, value)))
          .catch((error) => this.#fail(context.request, context.response, error, context))
      }

      if (context.response.sent) return
      return this.#write(context, result).catch((error) =>
        this.#fail(context.request, context.response, error, context),
      )
    } catch (error) {
      return this.#fail(context.request, context.response, error, context)
    }
  }

  #write(context: HttpContext, result: unknown): Promise<void> {
    const { request, response } = context
    const explicit = (response as { statusExplicit?: boolean }).statusExplicit === true

    if (result === undefined || result === null) {
      if (!explicit && response.statusCode === 200) {
        response.status(defaultSuccessStatus(request.method, result))
      }
      return response.send(null)
    }

    if (!explicit && response.statusCode === 200) {
      const inferred = defaultSuccessStatus(request.method, result)
      if (inferred !== 200) response.status(inferred)
    }

    if (isBodyless(response.statusCode)) {
      return response.send(null)
    }

    const { body, contentType } = serialize(result)
    if (body === undefined) {
      return response.send(result as never)
    }

    if (response.getHeader("content-type") === undefined) response.type(contentType)

    // The ETag and compression policies live in ctx.state, which is built lazily — when no
    // stage has touched it there is nothing to consult, and the body (usually still a
    // string) goes straight to the adapter, where `end(string)` merges headers and body
    // into a single write. Converting to bytes here would forfeit that.
    if (!context.hasState) {
      return response.send(body)
    }

    return this.#writeWithPolicies(context, body)
  }

  async #writeWithPolicies(context: HttpContext, body: string | Uint8Array): Promise<void> {
    const { response } = context
    const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : body

    const tagged = this.#applyEtag(context, bytes)
    if (tagged === "not-modified") {
      response.status(304).removeHeader("content-type")
      return response.send(null)
    }

    const finalBody = await this.#applyCompression(context, bytes)
    return response.send(finalBody)
  }

  #applyEtag(context: HttpContext, body: Uint8Array): "sent" | "not-modified" {
    const status = context.response.statusCode
    if (status < 200 || status >= 300) return "sent"

    const policy = context.state.get(ETAG_POLICY) as EtagPolicy | undefined
    const existing = context.response.getHeader("etag")
    let tag: string | undefined

    if (typeof existing === "string") {
      tag = existing
    } else if (policy !== undefined && body.byteLength <= policy.maxBytes) {
      tag = computeEtag(body, policy.weak)
      context.response.header("etag", tag)
    }

    if (tag === undefined) return "sent"

    const method = context.request.method
    if (method !== "GET" && method !== "HEAD") return "sent"

    return matchesEtag(context.request.header("if-none-match"), tag) ? "not-modified" : "sent"
  }

  async #applyCompression(context: HttpContext, body: Uint8Array): Promise<Uint8Array> {
    const policy = context.state.get(COMPRESSION_POLICY) as CompressionPolicy | undefined
    if (policy === undefined || body.byteLength < policy.threshold) return body

    if (context.response.statusCode === 206) return body
    if (context.response.getHeader("content-encoding") !== undefined) return body

    const cacheControl = String(context.response.getHeader("cache-control") ?? "").toLowerCase()
    if (cacheControl.includes("no-transform")) return body

    const contentType = String(context.response.getHeader("content-type") ?? "")
    if (!policy.matches(contentType)) return body

    context.response.appendHeader("vary", "Accept-Encoding")

    const encoding = negotiateEncoding(context.request.header("accept-encoding"), policy.encodings)
    if (encoding === undefined) return body

    try {
      const compressed = await compressAsync(body, encoding, policy.level)
      if (compressed.byteLength >= body.byteLength) return body

      context.response.header("content-encoding", encoding).removeHeader("content-length")

      const currentEtag = context.response.getHeader("etag")
      if (typeof currentEtag === "string" && !currentEtag.startsWith("W/")) {
        context.response.header("etag", `W/${currentEtag}`)
      }

      return compressed
    } catch (error) {
      this.#logger.warn("Compression failed; sending the body uncompressed", {
        encoding,
        error: error instanceof Error ? error.message : String(error),
      })
      return body
    }
  }

  async #resolveTenant(request: HttpRequest): Promise<Tenant | undefined> {
    const tenancy = this.#options.tenancy
    if (tenancy === undefined) return undefined

    const identifier = await tenancy.resolver.resolve({
      headers: request.headers,
      host: request.host,
      path: request.path,
      query: flattenQuery(request.query),
      claims: undefined,
    })

    if (identifier === undefined) {
      if (tenancy.fallback !== undefined) return tenancy.fallback
      if (!tenancy.required) return undefined
      throw new NotFound("No tenant could be identified for this request.", {
        details: { resolver: tenancy.resolver.name },
      })
    }

    const tenant = await tenancy.registry.find(identifier)
    if (tenant === undefined) {
      throw new NotFound(`Unknown tenant "${identifier}".`, { details: { tenant: identifier } })
    }

    if (tenant.status !== "active") {
      throw new NotFound(`Tenant "${identifier}" is ${tenant.status}.`, {
        details: { tenant: identifier, status: tenant.status },
      })
    }

    return tenant
  }

  async #fail(
    request: HttpRequest,
    response: HttpResponse,
    error: unknown,
    context: HttpContext | undefined,
  ): Promise<void> {
    const requestId = context?.requestId ?? "-"
    const mapped = toErrorResponse(error, requestId)
    const logger = context?.logger ?? this.#logger

    if (mapped.unexpected) {
      logger.error("Unhandled error while serving a request", {
        method: request.method,
        path: request.path,
        route: context?.route?.pattern ?? null,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
    }

    if (response.sent) return

    try {
      response.status(mapped.status)
      response.type("application/json; charset=utf-8")
      for (const [name, value] of Object.entries(mapped.headers)) response.header(name, value)
      await response.json(mapped.body)
    } catch (writeError) {
      logger.error("Failed to write the error response", {
        error: writeError instanceof Error ? writeError.message : String(writeError),
      })
    }
  }
}

interface Serialized {
  readonly body: string | Uint8Array | undefined
  readonly contentType: string
}

/**
 * Text results stay strings: the adapter's `end(string)` path writes headers and body in
 * one pass with the UTF-8 encoding done at the socket, so converting to a `Buffer` here
 * would only add an allocation. Bytes are produced lazily, and only when a policy
 * (ETag, compression) actually needs to measure them.
 */
function serialize(result: unknown): Serialized {
  if (typeof result === "string") {
    return { body: result, contentType: "text/plain; charset=utf-8" }
  }

  if (result instanceof Uint8Array) {
    return { body: result, contentType: "application/octet-stream" }
  }

  if (typeof result === "object" && result !== null && Symbol.asyncIterator in result) {
    return { body: undefined, contentType: "application/octet-stream" }
  }

  return { body: JSON.stringify(result), contentType: "application/json" }
}

/**
 * Chains the adapter's client-disconnect signal into the request's own controller, so a
 * handler that threads `ctx.signal` into a database call or a fetch stops doing work for a
 * caller that has already hung up.
 */
function linkClientAbort(upstream: AbortSignal | undefined, controller: AbortController): void {
  if (upstream === undefined) return
  if (upstream.aborted) {
    controller.abort(upstream.reason)
    return
  }
  // onabort assignment instead of addEventListener: same semantics for a signal we own,
  // without the event-target subscription machinery on every request.
  ;(upstream as { onabort: (() => void) | null }).onabort = () => controller.abort(upstream.reason)
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  )
}

function flattenQuery(
  query: Readonly<Record<string, string | readonly string[]>>,
): Readonly<Record<string, string | undefined>> {
  const flat: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(query)) {
    flat[key] = Array.isArray(value) ? value[0] : (value as string)
  }
  return flat
}
