/**
 * Attributes serialized onto a `Set-Cookie` header.
 *
 * Distinct from {@link CookieParserOptions}, which configures the `cookies()` stage that
 * reads them back in.
 */
export interface CookieAttributes {
  domain?: string
  path?: string
  expires?: Date
  maxAge?: number
  httpOnly?: boolean
  secure?: boolean
  partitioned?: boolean
  sameSite?: "strict" | "lax" | "none"
}

/** Anything a handler may return, or hand to {@link HttpResponse.send}. */
export type ResponseBody =
  | string
  | Uint8Array
  | AsyncIterable<Uint8Array>
  | object
  | null
  | undefined

/**
 * The outbound response.
 *
 * Handlers normally just return a value and let the pipeline serialize it. Reach for this
 * when the response needs a status, a header, a stream, or a redirect.
 */
export interface HttpResponse {
  /** Status code set so far. */
  readonly statusCode: number
  /** Whether the response has been written. Further mutations throw. */
  readonly sent: boolean
  /** Set the status code. */
  status(code: number): this
  /** Set a header, replacing any previous value. */
  header(name: string, value: string | readonly string[]): this
  /** Append a header without replacing existing values. */
  appendHeader(name: string, value: string): this
  /** Read a header set so far. */
  getHeader(name: string): string | readonly string[] | undefined
  /** Remove a header. */
  removeHeader(name: string): this
  /** Set `Content-Type`. */
  type(contentType: string): this
  /** Serialize a cookie into `Set-Cookie`. */
  cookie(name: string, value: string, options?: CookieAttributes): this
  /** Expire a cookie. */
  clearCookie(name: string, options?: CookieAttributes): this
  /** Send a redirect and end the response. */
  redirect(location: string, status?: number): Promise<void>
  /** Write the body and end the response. */
  send(body?: ResponseBody): Promise<void>
  /** Write a JSON body and end the response. */
  json(body: unknown): Promise<void>
  /** The adapter's native response object. Escape hatch; avoid in portable code. */
  readonly raw: unknown
}

const RESERVED = /[;=\n\r]/
const RESERVED_ATTR = /[;\r\n]/

/**
 * Serializes one `Set-Cookie` header value.
 *
 * @throws {TypeError} When a name or attribute contains a character that would let a caller
 * inject additional cookie attributes or headers.
 */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieAttributes = {},
): string {
  if (RESERVED.test(name)) {
    throw new TypeError(`Cookie name "${name}" contains a reserved character.`)
  }
  if (options.domain !== undefined && RESERVED_ATTR.test(options.domain)) {
    throw new TypeError(`Cookie domain "${options.domain}" contains a reserved character.`)
  }
  if (options.path !== undefined && RESERVED_ATTR.test(options.path)) {
    throw new TypeError(`Cookie path "${options.path}" contains a reserved character.`)
  }
  if (options.maxAge !== undefined && !Number.isFinite(options.maxAge)) {
    throw new TypeError("Cookie maxAge must be a finite number.")
  }
  if (options.expires !== undefined && Number.isNaN(options.expires.getTime())) {
    throw new TypeError("Cookie expires must be a valid Date.")
  }

  const encoded = encodeURIComponent(value)
  const parts = [`${name}=${encoded}`]

  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`)
  if (options.domain !== undefined) parts.push(`Domain=${options.domain}`)
  parts.push(`Path=${options.path ?? "/"}`)
  if (options.expires !== undefined) parts.push(`Expires=${options.expires.toUTCString()}`)
  if (options.httpOnly === true) parts.push("HttpOnly")
  if (options.secure === true) parts.push("Secure")
  if (options.partitioned === true) parts.push("Partitioned")
  if (options.sameSite !== undefined) {
    parts.push(`SameSite=${options.sameSite.charAt(0).toUpperCase()}${options.sameSite.slice(1)}`)
  }

  return parts.join("; ")
}

/** Parses a `Cookie` request header. */
export function parseCookies(header: string | undefined): Readonly<Record<string, string>> {
  if (header === undefined || header.length === 0) return EMPTY_COOKIES

  const cookies: Record<string, string> = Object.create(null) as Record<string, string>

  for (const pair of header.split(";")) {
    const equals = pair.indexOf("=")
    if (equals === -1) continue

    const name = pair.slice(0, equals).trim()
    if (name.length === 0 || name in cookies) continue

    let value = pair.slice(equals + 1).trim()
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1)
    }

    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }

  return cookies
}

const EMPTY_COOKIES: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
)
