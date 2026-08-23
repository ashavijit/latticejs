/**
 * Lifetime of a resolved provider.
 *
 * Scopes are ordered from widest to narrowest. A provider may only depend on providers of
 * equal or wider scope; the reverse — scope widening — is rejected during graph validation
 * rather than at first request.
 */
export const Scope = {
  /** One instance per application. The default. */
  Singleton: "singleton",
  /** One instance per module instance. */
  Module: "module",
  /** One instance per resolved tenant. */
  Tenant: "tenant",
  /** One instance per inbound request or message. */
  Request: "request",
  /** A new instance on every resolve. Never cached. */
  Transient: "transient",
} as const

export type Scope = (typeof Scope)[keyof typeof Scope]

const RANK: Record<Scope, number> = {
  [Scope.Singleton]: 0,
  [Scope.Module]: 1,
  [Scope.Tenant]: 2,
  [Scope.Request]: 3,
  [Scope.Transient]: 4,
}

/** Scopes that own a cache keyed by an active container instance. */
export const CACHED_SCOPES: readonly Scope[] = [
  Scope.Singleton,
  Scope.Module,
  Scope.Tenant,
  Scope.Request,
]

/**
 * Reports whether `dependent` may depend on `dependency` without widening a lifetime.
 *
 * Transient is treated as the narrowest scope: it may depend on anything, and anything may
 * depend on it, because it is never cached.
 */
export function isScopeCompatible(dependent: Scope, dependency: Scope): boolean {
  if (dependency === Scope.Transient) return true
  return RANK[dependent] >= RANK[dependency]
}

/** Sort key for a scope, widest first. Exposed for deterministic graph output. */
export function scopeRank(scope: Scope): number {
  return RANK[scope]
}
