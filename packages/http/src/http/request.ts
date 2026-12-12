/** Query values, repeated keys collected into an array. */
export type QueryValue = string | readonly string[]

/**
 * What a route's contract determines about its request.
 *
 * Defaults describe an unvalidated request: params are strings, query values may repeat, and
 * the body is `unknown` until something parses it.
 */
export interface RequestShape {
  params: Readonly<Record<string, string>>
  query: Readonly<Record<string, QueryValue>>
  body: unknown
}

/**
 * The inbound request, normalized across adapters.
 *
 * Header names are lower-cased on the way in, so `headers["content-type"]` works whatever the
 * client sent and whichever server implementation is underneath.
 */
export interface HttpRequest<S extends RequestShape = RequestShape> {
  readonly method: string
  /** Raw request target, including the query string. */
  readonly url: string
  /** Path with the query stripped, slashes collapsed, trailing slash removed. */
  readonly path: string
  /** Query values, replaced by the validated shape once a contract runs. */
  query: S["query"]
  readonly headers: Readonly<Record<string, string | undefined>>
  /** Route parameters. Empty until the router matches. */
  params: S["params"]
  /** Parsed body. `undefined` until a body-parsing stage runs. */
  body: S["body"]
  /** Parsed cookies. Empty until the cookie stage runs. */
  cookies: Readonly<Record<string, string>>
  readonly protocol: string
  readonly host: string
  /** Remote address, honouring trusted proxy headers when configured. */
  readonly ip: string
  /** The adapter's native request object. Escape hatch; avoid in portable code. */
  readonly raw: unknown
  /**
   * Aborts when the client disconnects before the response completes.
   *
   * Optional so bespoke adapters and hand-built test requests need not supply one; the
   * transport treats an absent signal as a client that never goes away.
   */
  readonly signal?: AbortSignal | undefined
  /** Reads a header by name, case-insensitively. */
  header(name: string): string | undefined
  /** Streams the raw body. Consumable once. */
  stream(): AsyncIterable<Uint8Array>
}

/**
 * Parses a query string, collecting repeated keys into arrays.
 *
 * Bracket syntax (`tags[]=a`) is treated as the literal key `tags[]`; we do not silently
 * reinterpret it, because two frameworks disagreeing about that is a classic source of bugs.
 */
export function parseQuery(url: string): Readonly<Record<string, QueryValue>> {
  const start = url.indexOf("?")
  if (start === -1 || start === url.length - 1) return EMPTY_QUERY

  const end = url.indexOf("#", start)
  const raw = end === -1 ? url.slice(start + 1) : url.slice(start + 1, end)
  const query: Record<string, QueryValue> = Object.create(null) as Record<string, QueryValue>

  for (const pair of raw.split("&")) {
    if (pair.length === 0) continue

    const equals = pair.indexOf("=")
    const key = decodeFormComponent(equals === -1 ? pair : pair.slice(0, equals))
    const value = equals === -1 ? "" : decodeFormComponent(pair.slice(equals + 1))

    if (key.length === 0 || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue
    }

    const existing = query[key]
    if (existing === undefined) {
      query[key] = value
    } else if (Array.isArray(existing)) {
      query[key] = [...existing, value]
    } else {
      query[key] = [existing as string, value]
    }
  }

  return query
}

const EMPTY_QUERY: Readonly<Record<string, QueryValue>> = Object.freeze(
  Object.create(null) as Record<string, QueryValue>,
)

/** Decodes one `application/x-www-form-urlencoded` component. */
export function decodeFormComponent(value: string): string {
  const plusFree = value.includes("+") ? value.replaceAll("+", " ") : value
  if (!plusFree.includes("%")) return plusFree
  try {
    return decodeURIComponent(plusFree)
  } catch {
    return plusFree
  }
}

export interface ClientAddressOptions {
  /**
   * Whether `X-Forwarded-For` may be believed.
   *
   * Off by default: trusting a client-supplied header lets anyone spoof their address, which
   * silently breaks rate limiting and audit logs.
   */
  trustProxy?: boolean
  /** How many proxies sit in front, counted from the right of the header. */
  proxyDepth?: number
}

/** Resolves the client address, consulting proxy headers only when configured to trust them. */
export function clientAddress(
  headers: Readonly<Record<string, string | undefined>>,
  socketAddress: string,
  options: ClientAddressOptions = {},
): string {
  if (options.trustProxy !== true) return socketAddress

  const forwarded = headers["x-forwarded-for"]
  if (forwarded === undefined || forwarded.length === 0) return socketAddress

  const hops = forwarded
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
  if (hops.length === 0) return socketAddress

  if (
    options.proxyDepth !== undefined &&
    (!Number.isFinite(options.proxyDepth) || options.proxyDepth <= 0)
  ) {
    return socketAddress
  }

  const depth = Math.floor(options.proxyDepth ?? 1)
  if (hops.length < depth) return socketAddress
  return hops[hops.length - depth] ?? socketAddress
}
