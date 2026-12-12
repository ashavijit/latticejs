import { type NamedStage, named } from "../pipeline/stage.js"

export interface ContentSecurityPolicyOptions {
  /** Directive name to source list. `false` disables CSP entirely. */
  directives?: Readonly<Record<string, readonly string[]>>
  /** Send as `Content-Security-Policy-Report-Only` instead of enforcing. */
  reportOnly?: boolean
}

export interface StrictTransportSecurityOptions {
  maxAge?: number
  includeSubDomains?: boolean
  preload?: boolean
}

export interface SecurityHeadersOptions {
  contentSecurityPolicy?: ContentSecurityPolicyOptions | false
  strictTransportSecurity?: StrictTransportSecurityOptions | false
  frameOptions?: "DENY" | "SAMEORIGIN" | false
  noSniff?: boolean
  referrerPolicy?: string | false
  permissionsPolicy?: Readonly<Record<string, readonly string[]>> | false
  crossOriginOpenerPolicy?: "same-origin" | "same-origin-allow-popups" | "unsafe-none" | false
  crossOriginResourcePolicy?: "same-origin" | "same-site" | "cross-origin" | false
  crossOriginEmbedderPolicy?: "require-corp" | "credentialless" | false
  /** Removes `X-Powered-By` and similar fingerprinting headers. */
  hidePoweredBy?: boolean
  /** Legacy `X-XSS-Protection: 0`, which disables broken browser filters. */
  xssProtection?: boolean
}

const DEFAULT_CSP: Readonly<Record<string, readonly string[]>> = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "font-src": ["'self'", "https:", "data:"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'self'"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "https:", "'unsafe-inline'"],
  "upgrade-insecure-requests": [],
}

/**
 * Sets the standard set of hardening response headers.
 *
 * The defaults are strict on purpose — a locked-down CSP, HSTS for two years, no framing, no
 * MIME sniffing. Relax individual directives deliberately rather than starting permissive and
 * hoping to tighten later.
 *
 * HSTS is only sent over HTTPS, since a browser ignores it on plain HTTP and sending it in
 * development only causes confusion.
 *
 * @example
 * ```ts
 * securityHeaders({
 *   contentSecurityPolicy: {
 *     directives: { "script-src": ["'self'", "https://cdn.example.com"] },
 *   },
 * })
 * ```
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): NamedStage {
  const csp = buildCsp(options.contentSecurityPolicy)
  const cspHeader =
    options.contentSecurityPolicy !== false && options.contentSecurityPolicy?.reportOnly === true
      ? "content-security-policy-report-only"
      : "content-security-policy"

  const hsts = buildHsts(options.strictTransportSecurity)
  const permissions = buildPermissionsPolicy(options.permissionsPolicy)
  const frame = options.frameOptions === undefined ? "SAMEORIGIN" : options.frameOptions
  const referrer = options.referrerPolicy === undefined ? "no-referrer" : options.referrerPolicy
  const coop =
    options.crossOriginOpenerPolicy === undefined ? "same-origin" : options.crossOriginOpenerPolicy
  const corp =
    options.crossOriginResourcePolicy === undefined
      ? "same-origin"
      : options.crossOriginResourcePolicy
  const coep = options.crossOriginEmbedderPolicy ?? false

  return named("securityHeaders", async (context, next) => {
    const { request, response } = context

    if (csp !== undefined) response.header(cspHeader, csp)
    if (hsts !== undefined && request.protocol.toLowerCase() === "https") {
      response.header("strict-transport-security", hsts)
    }
    if (frame !== false) response.header("x-frame-options", frame)
    if (options.noSniff !== false) response.header("x-content-type-options", "nosniff")
    if (referrer !== false) response.header("referrer-policy", referrer)
    if (permissions !== undefined) response.header("permissions-policy", permissions)
    if (coop !== false) response.header("cross-origin-opener-policy", coop)
    if (corp !== false) response.header("cross-origin-resource-policy", corp)
    if (coep !== false) response.header("cross-origin-embedder-policy", coep)
    if (options.xssProtection !== false) response.header("x-xss-protection", "0")
    if (options.hidePoweredBy !== false) response.removeHeader("x-powered-by")

    return next()
  })
}

function buildCsp(options: ContentSecurityPolicyOptions | false | undefined): string | undefined {
  if (options === false) return undefined

  const directives =
    options?.directives === undefined ? DEFAULT_CSP : { ...DEFAULT_CSP, ...options.directives }
  const parts: string[] = []

  for (const [directive, sources] of Object.entries(directives)) {
    parts.push(sources.length === 0 ? directive : `${directive} ${sources.join(" ")}`)
  }

  return parts.length === 0 ? undefined : parts.join("; ")
}

function buildHsts(
  options: StrictTransportSecurityOptions | false | undefined,
): string | undefined {
  if (options === false) return undefined

  const maxAge = options?.maxAge ?? 63_072_000
  if (!Number.isFinite(maxAge) || maxAge < 0) {
    throw new TypeError("Strict-Transport-Security maxAge must be a finite non-negative number.")
  }
  const parts = [`max-age=${Math.floor(maxAge)}`]

  if (options?.includeSubDomains !== false) parts.push("includeSubDomains")
  if (options?.preload === true) parts.push("preload")

  return parts.join("; ")
}

function buildPermissionsPolicy(
  policy: Readonly<Record<string, readonly string[]>> | false | undefined,
): string | undefined {
  if (policy === false) return undefined

  const directives = policy ?? {
    camera: [],
    microphone: [],
    geolocation: [],
    "interest-cohort": [],
  }

  const parts = Object.entries(directives).map(
    ([feature, allow]) => `${feature}=(${allow.join(" ")})`,
  )

  return parts.length === 0 ? undefined : parts.join(", ")
}
