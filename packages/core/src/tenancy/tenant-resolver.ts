import { type Token, token } from "../di/token.js"

/**
 * Transport-agnostic signals a resolver may look at.
 *
 * HTTP fills all of them; a queue consumer fills `headers` from message attributes; a
 * workflow step fills `claims` from the workflow's owner. Resolvers therefore work
 * unchanged across every surface.
 */
export interface TenantHints {
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly host: string | undefined
  readonly path: string | undefined
  readonly query: Readonly<Record<string, string | undefined>>
  readonly claims: Readonly<Record<string, unknown>> | undefined
}

/** Extracts a tenant identifier from the incoming unit of work. */
export interface TenantResolver {
  readonly name: string
  resolve(hints: TenantHints): string | undefined | Promise<string | undefined>
}

/** Token the active resolver binds to. */
export const TENANT_RESOLVER: Token<TenantResolver> = token<TenantResolver>("TenantResolver")

/**
 * Reads the tenant from a request header.
 *
 * Safe for server-to-server traffic. Do not use it on a public edge without also verifying
 * the caller is allowed to act for that tenant.
 */
export function headerResolver(header = "x-tenant-id"): TenantResolver {
  const key = header.toLowerCase()
  return {
    name: `header:${key}`,
    resolve: (hints) => hints.headers[key]?.trim() || undefined,
  }
}

/**
 * Reads the tenant from the first of several headers that carries a value.
 *
 * Different callers often identify a tenant differently — a partner gateway sends
 * `x-tenant-id`, an internal service sends `x-org-id`, a legacy client sends
 * `x-customer-code`. Order the list by how much you trust the source.
 *
 * @example
 * ```ts
 * headersResolver(["x-tenant-id", "x-org-id", "x-customer-code"])
 * ```
 */
export function headersResolver(headers: readonly string[]): TenantResolver {
  const keys = headers.map((header) => header.toLowerCase())
  return {
    name: `headers:${keys.join("|")}`,
    resolve: (hints) => {
      for (const key of keys) {
        const value = hints.headers[key]?.trim()
        if (value !== undefined && value !== "") return value
      }
      return undefined
    },
  }
}

/**
 * Maps a raw identifier onto a canonical tenant id.
 *
 * Use it when clients send codes, slugs or legacy keys that are not the tenant id itself.
 *
 * @example
 * ```ts
 * mapResolver(headersResolver(["x-customer-code"]), { "ACME-01": "acme", "GBX": "globex" })
 * ```
 */
export function mapResolver(
  inner: TenantResolver,
  mapping: Readonly<Record<string, string>>,
): TenantResolver {
  return {
    name: `map(${inner.name})`,
    resolve: async (hints) => {
      const raw = await inner.resolve(hints)
      return raw !== undefined && Object.hasOwn(mapping, raw) ? mapping[raw] : undefined
    },
  }
}

/**
 * Reads the tenant from a subdomain: `acme.app.example.com` resolves `acme`.
 *
 * @param options.baseDomain - The suffix to strip. Required, so `www` and bare apex hosts
 * cannot be mistaken for tenants.
 * @param options.exclude - Labels that are never tenants, such as `www` or `api`.
 */
export function subdomainResolver(options: {
  baseDomain: string
  exclude?: readonly string[]
}): TenantResolver {
  const suffix = `.${options.baseDomain.replace(/^\./, "").toLowerCase()}`
  const excluded = new Set((options.exclude ?? ["www", "api", "admin"]).map((v) => v.toLowerCase()))

  return {
    name: `subdomain:${options.baseDomain}`,
    resolve: (hints) => {
      const host = hints.host?.toLowerCase().split(":")[0]
      if (host === undefined || !host.endsWith(suffix)) return undefined

      const label = host.slice(0, -suffix.length)
      if (label === "" || label.includes(".") || excluded.has(label)) return undefined
      return label
    },
  }
}

/**
 * Reads the tenant from a path segment: `/t/acme/users` resolves `acme`.
 *
 * @param options.prefix - Segment that must precede the identifier. Omit to read the first
 * segment directly.
 */
export function pathResolver(options: { prefix?: string } = {}): TenantResolver {
  const prefix = options.prefix?.replace(/^\/|\/$/g, "")

  return {
    name: `path:${prefix ?? "<first-segment>"}`,
    resolve: (hints) => {
      const cleanPath = hints.path?.split(/[?#]/)[0]
      const segments = cleanPath?.split("/").filter((segment) => segment !== "") ?? []
      if (prefix === undefined) return segments[0]
      return segments[0] === prefix ? segments[1] : undefined
    },
  }
}

/** Reads the tenant from a verified token claim. The safest option on a public edge. */
export function claimResolver(claim = "tenant_id"): TenantResolver {
  return {
    name: `claim:${claim}`,
    resolve: (hints) => {
      const value = hints.claims?.[claim]
      return typeof value === "string" && value !== "" ? value : undefined
    },
  }
}

/** Reads the tenant from a query parameter. Intended for local development only. */
export function queryResolver(parameter = "tenant"): TenantResolver {
  return {
    name: `query:${parameter}`,
    resolve: (hints) => hints.query[parameter]?.trim() || undefined,
  }
}

/** Always resolves the same tenant. Used in single-tenant deployments and tests. */
export function staticResolver(tenantId: string): TenantResolver {
  return {
    name: `static:${tenantId}`,
    resolve: () => tenantId,
  }
}

/**
 * Tries each resolver in order and takes the first identifier produced.
 *
 * Order matters: put the trustworthy source first so a spoofable header cannot override a
 * verified claim.
 *
 * @example
 * ```ts
 * compositeResolver([claimResolver(), subdomainResolver({ baseDomain: "app.example.com" })])
 * ```
 */
export function compositeResolver(resolvers: readonly TenantResolver[]): TenantResolver {
  return {
    name: `composite(${resolvers.map((resolver) => resolver.name).join(", ")})`,
    resolve: async (hints) => {
      for (const resolver of resolvers) {
        const resolved = await resolver.resolve(hints)
        if (resolved !== undefined && resolved !== "") return resolved
      }
      return undefined
    },
  }
}
