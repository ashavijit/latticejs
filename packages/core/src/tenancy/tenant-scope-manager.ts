import type { Container, ScopeState } from "../di/container.js"
import { createNoopLogger, type Logger } from "../observability/logger.js"
import type { Tenant } from "./tenant.js"

export interface TenantScopeManagerOptions {
  /**
   * Maximum number of tenant scopes kept warm.
   *
   * The limit is soft: a scope that is still serving a request is never torn down, so a
   * burst across many tenants briefly exceeds it rather than breaking in-flight work.
   */
  maxTenants?: number
  /** Idle time after which a tenant's resources are released. */
  idleTimeoutMs?: number
  /** How often idle scopes are swept. */
  sweepIntervalMs?: number
  logger?: Logger
}

/** A borrowed tenant scope. Must be released exactly once. */
export interface TenantLease {
  readonly tenant: Tenant
  readonly scope: ScopeState
  release(): void
}

interface Entry {
  readonly tenant: Tenant
  readonly scope: ScopeState
  refCount: number
  lastUsedAt: number
  readonly createdAt: number
  evicted: boolean
}

export interface TenantScopeStats {
  readonly warm: number
  readonly inUse: number
  readonly maxTenants: number
  readonly evictions: number
}

/**
 * Owns one dependency injection scope per tenant.
 *
 * This is what makes a single process safe to run for many customers: every tenant-scoped
 * provider — a connection pool, an S3 client, a per-tenant cache — is built once per tenant
 * and torn down when that tenant goes idle, under a bounded budget so one process cannot
 * accumulate resources for every tenant that has ever connected.
 *
 * Scopes are reference-counted. Eviction never disposes a scope that a request is still
 * using, so a slow request cannot have its database pool closed underneath it.
 */
export class TenantScopeManager {
  readonly #container: Container
  readonly #entries = new Map<string, Entry>()
  readonly #maxTenants: number
  readonly #idleTimeoutMs: number
  readonly #logger: Logger
  readonly #sweeper: NodeJS.Timeout | undefined
  #evictions = 0
  #closed = false

  constructor(container: Container, options: TenantScopeManagerOptions = {}) {
    this.#container = container
    this.#maxTenants = Math.max(1, options.maxTenants ?? 100)
    this.#idleTimeoutMs = Math.max(1_000, options.idleTimeoutMs ?? 300_000)
    this.#logger = options.logger ?? createNoopLogger()

    const interval = Math.max(1_000, options.sweepIntervalMs ?? 60_000)
    this.#sweeper = setInterval(() => {
      void this.sweep()
    }, interval)
    this.#sweeper.unref?.()
  }

  /**
   * Borrows the scope for a tenant, creating it on first use.
   *
   * @throws {Error} When the manager has already been closed.
   */
  acquire(tenant: Tenant): TenantLease {
    if (this.#closed) {
      throw new Error("TenantScopeManager is closed; the application is shutting down.")
    }

    const entry = this.#touch(tenant)
    entry.refCount += 1
    if (this.#entries.size > this.#maxTenants) void this.#trim()

    let released = false
    return {
      tenant: entry.tenant,
      scope: entry.scope,
      release: () => {
        if (released) return
        released = true
        entry.refCount = Math.max(0, entry.refCount - 1)
        if (entry.refCount === 0 && entry.evicted) {
          if (this.#entries.get(entry.tenant.id) === entry) {
            this.#entries.delete(entry.tenant.id)
          }
          void this.#dispose(entry, "explicit")
          return
        }
        entry.lastUsedAt = Date.now()
      },
    }
  }

  /** Runs `fn` with the tenant's scope, releasing it even if `fn` throws. */
  async withTenant<T>(tenant: Tenant, fn: (scope: ScopeState) => Promise<T>): Promise<T> {
    const lease = this.acquire(tenant)
    try {
      return await fn(lease.scope)
    } finally {
      lease.release()
    }
  }

  /**
   * Disposes a tenant's scope immediately once it is no longer in use.
   *
   * Call this when a tenant is suspended, deleted, or has its connection details rotated.
   */
  async evict(tenantId: string): Promise<boolean> {
    const entry = this.#entries.get(tenantId)
    if (entry === undefined) return false

    if (entry.refCount > 0) {
      this.#logger.debug("Tenant scope busy; deferring eviction", {
        tenant: tenantId,
        refCount: entry.refCount,
      })
      entry.evicted = true
      entry.lastUsedAt = 0
      return false
    }

    this.#entries.delete(tenantId)
    await this.#dispose(entry, "explicit")
    return true
  }

  /** Releases every idle scope past the idle timeout, and trims to the size budget. */
  async sweep(): Promise<void> {
    if (this.#closed) return

    const now = Date.now()
    const expired = [...this.#entries.values()].filter(
      (entry) => entry.refCount === 0 && now - entry.lastUsedAt >= this.#idleTimeoutMs,
    )

    for (const entry of expired) {
      if (entry.refCount > 0 || this.#entries.get(entry.tenant.id) !== entry) continue
      this.#entries.delete(entry.tenant.id)
      await this.#dispose(entry, "idle")
    }

    await this.#trim()
  }

  /** Disposes every scope and stops the sweeper. Idempotent. */
  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    if (this.#sweeper !== undefined) clearInterval(this.#sweeper)

    const entries = [...this.#entries.values()]
    this.#entries.clear()
    for (const entry of entries) await this.#dispose(entry, "shutdown")
  }

  /** Current occupancy, for metrics and `lattice doctor`. */
  stats(): TenantScopeStats {
    let inUse = 0
    for (const entry of this.#entries.values()) {
      if (entry.refCount > 0) inUse += 1
    }
    return {
      warm: this.#entries.size,
      inUse,
      maxTenants: this.#maxTenants,
      evictions: this.#evictions,
    }
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.close()
  }

  #touch(tenant: Tenant): Entry {
    const existing = this.#entries.get(tenant.id)
    if (existing !== undefined) {
      existing.lastUsedAt = Date.now()
      this.#entries.delete(tenant.id)
      this.#entries.set(tenant.id, existing)
      return existing
    }

    const now = Date.now()
    const entry: Entry = {
      tenant,
      scope: this.#container.createTenantScope(tenant.id),
      refCount: 0,
      lastUsedAt: now,
      createdAt: now,
      evicted: false,
    }
    this.#entries.set(tenant.id, entry)
    this.#logger.debug("Tenant scope created", { tenant: tenant.id, warm: this.#entries.size })

    return entry
  }

  async #trim(): Promise<void> {
    if (this.#entries.size <= this.#maxTenants) return

    for (const [id, entry] of this.#entries) {
      if (this.#entries.size <= this.#maxTenants) break
      if (entry.refCount > 0 || this.#entries.get(id) !== entry) continue
      this.#entries.delete(id)
      await this.#dispose(entry, "capacity")
    }

    if (this.#entries.size > this.#maxTenants) {
      this.#logger.warn("Tenant scope budget exceeded; every warm scope is in use", {
        warm: this.#entries.size,
        maxTenants: this.#maxTenants,
      })
    }
  }

  async #dispose(entry: Entry, reason: string): Promise<void> {
    this.#evictions += 1
    try {
      await this.#container.closeScope(entry.scope)
      this.#logger.debug("Tenant scope disposed", { tenant: entry.tenant.id, reason })
    } catch (error) {
      this.#logger.error("Tenant scope disposal failed", {
        tenant: entry.tenant.id,
        reason,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
