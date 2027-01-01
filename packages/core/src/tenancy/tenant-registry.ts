import { type Token, token } from "../di/token.js"
import type { Tenant } from "./tenant.js"

/**
 * The source of truth for which tenants exist.
 *
 * The in-memory implementation covers static deployments; a database-backed registry is a
 * plugin that implements this same interface, so nothing downstream changes.
 */
export interface TenantRegistry {
  /** Returns the tenant, or `undefined` when the identifier is unknown. */
  find(id: string): Promise<Tenant | undefined>
  /** Every known tenant. Used by `lattice doctor` and provisioning jobs. */
  list(): Promise<readonly Tenant[]>
}

/** Token every registry implementation binds to. */
export const TENANT_REGISTRY: Token<TenantRegistry> = token<TenantRegistry>("TenantRegistry")

/**
 * A registry backed by a fixed list.
 *
 * @example
 * ```ts
 * new InMemoryTenantRegistry([
 *   createTenant("acme", { metadata: { databaseUrl: process.env.ACME_DB } }),
 *   createTenant("globex", { metadata: { databaseUrl: process.env.GLOBEX_DB } }),
 * ])
 * ```
 */
export class InMemoryTenantRegistry implements TenantRegistry {
  readonly #tenants = new Map<string, Tenant>()

  constructor(tenants: readonly Tenant[] = []) {
    for (const tenant of tenants) this.#tenants.set(tenant.id, tenant)
  }

  async find(id: string): Promise<Tenant | undefined> {
    return this.#tenants.get(id)
  }

  async list(): Promise<readonly Tenant[]> {
    return [...this.#tenants.values()]
  }

  /** Adds or replaces a tenant at runtime, for provisioning flows and tests. */
  upsert(tenant: Tenant): void {
    this.#tenants.set(tenant.id, tenant)
  }

  /** Removes a tenant. Its scope is evicted the next time the manager sweeps. */
  remove(id: string): boolean {
    return this.#tenants.delete(id)
  }
}

/**
 * A registry that delegates to a loader and caches results.
 *
 * Wrap a database lookup with this so tenant resolution does not hit the database on every
 * request.
 */
export class CachingTenantRegistry implements TenantRegistry {
  readonly #loader: (id: string) => Promise<Tenant | undefined>
  readonly #listAll: () => Promise<readonly Tenant[]>
  readonly #ttlMs: number
  readonly #maxEntries: number
  readonly #cache = new Map<string, { tenant: Tenant | undefined; expiresAt: number }>()
  readonly #inflight = new Map<string, Promise<Tenant | undefined>>()

  constructor(options: {
    load: (id: string) => Promise<Tenant | undefined>
    list?: () => Promise<readonly Tenant[]>
    ttlMs?: number
    maxEntries?: number
  }) {
    this.#loader = options.load
    this.#listAll = options.list ?? (async () => [])
    this.#ttlMs = options.ttlMs ?? 60_000
    this.#maxEntries = Math.max(1, options.maxEntries ?? 10_000)
  }

  async find(id: string): Promise<Tenant | undefined> {
    const cached = this.#cache.get(id)
    if (cached !== undefined) {
      if (cached.expiresAt > Date.now()) {
        this.#cache.delete(id)
        this.#cache.set(id, cached)
        return cached.tenant
      }
      this.#cache.delete(id)
    }

    const existing = this.#inflight.get(id)
    if (existing !== undefined) return existing

    const pending = this.#loader(id).then(
      (tenant) => {
        this.#inflight.delete(id)
        this.#setCache(id, tenant)
        return tenant
      },
      (error) => {
        this.#inflight.delete(id)
        throw error
      },
    )
    this.#inflight.set(id, pending)
    return pending
  }

  async list(): Promise<readonly Tenant[]> {
    return this.#listAll()
  }

  /** Drops a cached entry so the next lookup reloads it. */
  invalidate(id: string): void {
    this.#cache.delete(id)
  }

  #setCache(id: string, tenant: Tenant | undefined): void {
    this.#cache.delete(id)
    this.#cache.set(id, { tenant, expiresAt: Date.now() + this.#ttlMs })
    while (this.#cache.size > this.#maxEntries) {
      const oldest = this.#cache.keys().next().value
      if (oldest === undefined) break
      this.#cache.delete(oldest)
    }
  }
}
