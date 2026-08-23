import { token } from "@latticejs/core"
import { type CacheAdapter, type CacheSetOptions, isStale } from "./adapter.js"

export interface GetOrSetOptions extends CacheSetOptions {}

/** What a cache did with a request, for metrics. */
export interface CacheStats {
  readonly hits: number
  readonly misses: number
  readonly stale: number
  /** Calls that waited on another caller's in-flight factory rather than running their own. */
  readonly coalesced: number
}

/**
 * The cache API application code uses.
 *
 * The reason this is not just the adapter: {@link CacheManager.getOrSet} coalesces concurrent
 * misses. Without that, a popular key expiring under load sends every in-flight request to
 * the database at once — the stampede that turns a cache expiry into an outage.
 */
export class CacheManager {
  readonly #adapter: CacheAdapter
  readonly #prefix: string
  readonly #defaultTtlMs: number | undefined
  readonly #inFlight = new Map<string, Promise<unknown>>()
  #hits = 0
  #misses = 0
  #stale = 0
  #coalesced = 0

  constructor(adapter: CacheAdapter, options: { prefix?: string; defaultTtlMs?: number } = {}) {
    this.#adapter = adapter
    this.#prefix = options.prefix ?? ""
    this.#defaultTtlMs = options.defaultTtlMs
  }

  /** The adapter underneath, for health checks and diagnostics. */
  get adapter(): CacheAdapter {
    return this.#adapter
  }

  /**
   * Returns a view whose keys are prefixed.
   *
   * The intended use in a multi-tenant deployment is `cache.namespace(tenant.id)`, so one
   * customer's cached value can never be served to another even if a key collides.
   */
  namespace(segment: string): CacheManager {
    return new CacheManager(this.#adapter, {
      prefix: `${this.#prefix}${segment}:`,
      ...(this.#defaultTtlMs === undefined ? {} : { defaultTtlMs: this.#defaultTtlMs }),
    })
  }

  /** Reads a value, or `undefined` when absent or expired. */
  async get<T>(key: string): Promise<T | undefined> {
    const entry = await this.#adapter.get(this.#key(key))
    if (entry === undefined) {
      this.#misses += 1
      return undefined
    }
    this.#hits += 1
    return entry.value as T
  }

  /** Writes a value. */
  async set<T>(key: string, value: T, options: CacheSetOptions = {}): Promise<void> {
    await this.#adapter.set(this.#key(key), value, this.#withDefaults(options))
  }

  /** Reports whether a live entry exists. */
  async has(key: string): Promise<boolean> {
    return (await this.#adapter.get(this.#key(key))) !== undefined
  }

  /** Removes one entry. */
  async delete(key: string): Promise<boolean> {
    return this.#adapter.delete(this.#key(key))
  }

  /** Removes every entry in this namespace. */
  async clear(): Promise<number> {
    return this.#adapter.clear(this.#prefix === "" ? undefined : this.#prefix)
  }

  /** Removes every entry carrying a tag, across namespaces. */
  async invalidateTag(tag: string): Promise<number> {
    return this.#adapter.invalidateTag(tag)
  }

  /**
   * Returns the cached value, computing and storing it on a miss.
   *
   * Concurrent misses for the same key share one `factory` call. A factory that throws is
   * not cached, and the rejection is delivered to every waiting caller.
   *
   * @example
   * ```ts
   * const user = await cache.getOrSet(`user:${id}`, () => repo.findById(id), {
   *   ttlMs: 60_000,
   *   tags: [`user:${id}`],
   * })
   * ```
   */
  async getOrSet<T>(
    key: string,
    factory: () => Promise<T> | T,
    options: GetOrSetOptions = {},
  ): Promise<T> {
    const full = this.#key(key)
    const entry = await this.#adapter.get(full)

    if (entry !== undefined) {
      if (!isStale(entry, Date.now())) {
        this.#hits += 1
        return entry.value as T
      }

      this.#stale += 1
      void this.#refresh(full, factory, options)
      return entry.value as T
    }

    const pending = this.#inFlight.get(full)
    if (pending !== undefined) {
      this.#coalesced += 1
      return pending as Promise<T>
    }

    this.#misses += 1
    const running = this.#produce(full, factory, options)
    this.#inFlight.set(full, running)

    try {
      return await running
    } finally {
      this.#inFlight.delete(full)
    }
  }

  /** Hit and miss counters since construction. */
  stats(): CacheStats {
    return {
      hits: this.#hits,
      misses: this.#misses,
      stale: this.#stale,
      coalesced: this.#coalesced,
    }
  }

  /** Reports whether the cache is reachable. Contributes to the readiness probe. */
  async onHealthCheck(): Promise<boolean> {
    const probe = `${this.#prefix}__health__`
    await this.#adapter.set(probe, 1, { ttlMs: 1_000 })
    const read = await this.#adapter.get(probe)
    await this.#adapter.delete(probe)
    return read?.value === 1
  }

  async #produce<T>(
    full: string,
    factory: () => Promise<T> | T,
    options: GetOrSetOptions,
  ): Promise<T> {
    const value = await factory()
    await this.#adapter.set(full, value, this.#withDefaults(options))
    return value
  }

  async #refresh<T>(
    full: string,
    factory: () => Promise<T> | T,
    options: GetOrSetOptions,
  ): Promise<void> {
    if (this.#inFlight.has(full)) return

    const running = this.#produce(full, factory, options).catch(() => undefined)
    this.#inFlight.set(full, running)
    await running
    this.#inFlight.delete(full)
  }

  #withDefaults(options: CacheSetOptions): CacheSetOptions {
    const ttlMs = options.ttlMs ?? this.#defaultTtlMs
    return {
      ...(ttlMs === undefined ? {} : { ttlMs }),
      ...(options.staleWhileRevalidateMs === undefined
        ? {}
        : { staleWhileRevalidateMs: options.staleWhileRevalidateMs }),
      ...(options.tags === undefined ? {} : { tags: options.tags }),
    }
  }

  #key(key: string): string {
    return `${this.#prefix}${key}`
  }
}

/** The application-wide cache. */
export const CACHE = token<CacheManager>("Cache")

/**
 * The cache namespaced to the current tenant.
 *
 * Tenant-scoped, so a key written while serving one customer is unreachable while serving
 * another.
 */
export const TENANT_CACHE = token<CacheManager>("TenantCache")
