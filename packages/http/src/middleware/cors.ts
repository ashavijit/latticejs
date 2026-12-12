import { type NamedStage, named } from "../pipeline/stage.js"

/** Decides whether an `Origin` is allowed. */
export type OriginPredicate = (origin: string) => boolean | Promise<boolean>

export interface CorsOptions {
  /**
   * Allowed origins.
   *
   * `true` reflects whatever the caller sent, which is only safe when `credentials` is off.
   * A list, a `RegExp` or a predicate is what production deployments should use.
   */
  origin?: boolean | string | readonly string[] | RegExp | OriginPredicate
  methods?: readonly string[]
  /** Request headers the browser may send. Omit to reflect what the preflight asked for. */
  allowedHeaders?: readonly string[]
  /** Response headers JavaScript may read. */
  exposedHeaders?: readonly string[]
  /** Whether cookies and `Authorization` may be sent. */
  credentials?: boolean
  /** How long a browser may cache the preflight, in seconds. */
  maxAge?: number
  /** Status for a successful preflight. 204 by default. */
  optionsSuccessStatus?: number
  /** Allow private-network preflights (Chrome's `Access-Control-Request-Private-Network`). */
  allowPrivateNetwork?: boolean
}

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"] as const

/**
 * Answers CORS preflights and annotates cross-origin responses.
 *
 * Built in rather than a dependency. Two rules it enforces that hand-rolled setups routinely
 * get wrong: `Vary: Origin` is always sent when the allowed origin depends on the request, so
 * a shared cache cannot serve one origin's response to another; and `origin: true` combined
 * with `credentials: true` is refused outright, because reflecting an arbitrary origin with
 * credentials is what turns CORS into a vulnerability.
 *
 * @throws {TypeError} At configuration time, for the credentialed-wildcard combination.
 */
export function cors(options: CorsOptions = {}): NamedStage {
  const origin = options.origin ?? true
  const credentials = options.credentials ?? false

  if (credentials && (origin === true || origin === "*")) {
    throw new TypeError(
      `cors({ origin: ${origin === "*" ? '"*"' : "true"}, credentials: true }) reflects any origin with credentials attached. Name the origins you trust, or turn credentials off.`,
    )
  }

  const methods = (options.methods ?? DEFAULT_METHODS).join(", ")
  const exposed = options.exposedHeaders?.join(", ")
  const allowed = options.allowedHeaders?.join(", ")
  const maxAge = options.maxAge === undefined ? undefined : String(options.maxAge)
  const preflightStatus = options.optionsSuccessStatus ?? 204
  const varies = origin !== false && origin !== "*"

  const apply = (
    permitted: boolean,
    requested: string,
    context: Parameters<Parameters<typeof named>[1]>[0],
    next: Parameters<Parameters<typeof named>[1]>[1],
  ): unknown => {
    const { request, response } = context
    const isPreflight =
      request.method === "OPTIONS" && request.header("access-control-request-method") !== undefined

    if (!permitted) {
      return isPreflight ? response.status(preflightStatus).send(null) : next()
    }

    response.header("access-control-allow-origin", typeof origin === "string" ? origin : requested)
    if (credentials) response.header("access-control-allow-credentials", "true")
    if (exposed !== undefined) response.header("access-control-expose-headers", exposed)

    if (!isPreflight) {
      return next()
    }

    response.header("access-control-allow-methods", methods)
    response.appendHeader("vary", "Access-Control-Request-Headers")

    const requestedHeaders = allowed ?? request.header("access-control-request-headers")
    if (requestedHeaders !== undefined) {
      response.header("access-control-allow-headers", requestedHeaders)
    }

    if (maxAge !== undefined) response.header("access-control-max-age", maxAge)
    if (
      options.allowPrivateNetwork === true &&
      request.header("access-control-request-private-network") === "true"
    ) {
      response.header("access-control-allow-private-network", "true")
    }

    if (preflightStatus !== 204) response.header("content-length", "0")
    return response.status(preflightStatus).send(null)
  }

  return named("cors", (context, next) => {
    const { request, response } = context
    const requested = request.header("origin")

    if (requested === undefined) return next()
    if (varies) response.appendHeader("vary", "Origin")

    const permitted = isAllowed(origin, requested)
    if (typeof permitted === "boolean") {
      return apply(permitted, requested, context, next)
    }

    return permitted.then((allowedResult) => apply(allowedResult, requested, context, next))
  })
}

function isAllowed(
  origin: NonNullable<CorsOptions["origin"]>,
  requested: string,
): boolean | Promise<boolean> {
  if (origin === true || origin === "*") return true
  if (origin === false) return false
  if (typeof origin === "string") return origin === requested
  if (Array.isArray(origin)) return origin.includes(requested)
  if (origin instanceof RegExp) {
    origin.lastIndex = 0
    return origin.test(requested)
  }
  return (origin as OriginPredicate)(requested)
}
