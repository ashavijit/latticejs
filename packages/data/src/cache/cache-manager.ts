import { randomUUID } from "node:crypto"
import { type Token, token } from "latticejs-core"
import { type CacheAdapter, type CacheSetOptions, isStale } from "./adapter.js"

export interface GetOrSetOptions extends CacheSetOptions {}

export interface CacheManagerOptions {
  prefix?: string
  defaultTtlMs?: number
  /** Invoked when a background stale-while-revalidate refresh rejects. */
  onRefreshError?: (key: string, error: unknown) => void
}

/** What a cache did with a request, for metrics. */
export interface CacheStats {
  readonly hits: number
  readonly misses: number
  readonly stale: number
  /** Calls that waited on another caller's in-flight factory rather than running their own. */
  readonly coalesced: number
}

interface SharedCacheState {
  readonly inFlight: Map<string, Promise<unknown>>
  readonly refreshing: Set<string>
  hits: number
  misses: number
  stale: number
  coalesced: number
  generation: number
}

function createSharedState(): SharedCacheState {
  return {
    inFlight: new Map<string, Promise<unknown>>(),
    refreshing: new Set<string>(),
    hits: 0,
    misses: 0,
    stale: 0,
    coalesced: 0,
    generation: 0,
  }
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
  readonly #onRefreshError: ((key: string, error: unknown) => void) | undefined
  readonly #state: SharedCacheState

  constructor(
    adapter: CacheAdapter,
    options: CacheManagerOptions = {},
    sharedState?: SharedCacheState,
  ) {
    this.#adapter = adapter
    this.#prefix = options.prefix ?? ""
    this.#defaultTtlMs = options.defaultTtlMs
    this.#onRefreshError = options.onRefreshError
    this.#state = sharedState ?? createSharedState()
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
    return new CacheManager(
      this.#adapter,
      {
        prefix: `${this.#prefix}${segment}:`,
        ...(this.#defaultTtlMs === undefined ? {} : { defaultTtlMs: this.#defaultTtlMs }),
        ...(this.#onRefreshError === undefined ? {} : { onRefreshError: this.#onRefreshError }),
      },
      this.#state,
    )
  }

  /** Reads a value, or `undefined` when absent or expired. */
  async get<T>(key: string): Promise<T | undefined> {
    const entry = await this.#adapter.get(this.#key(key))
    if (entry === undefined) {
      this.#state.misses += 1
      return undefined
    }
    this.#state.hits += 1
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
    this.#state.generation += 1
    return this.#adapter.delete(this.#key(key))
  }

  /** Removes every entry in this namespace. */
  async clear(): Promise<number> {
    this.#state.generation += 1
    return this.#adapter.clear(this.#prefix === "" ? undefined : this.#prefix)
  }

  /** Removes every entry carrying a tag within this namespace. */
  async invalidateTag(tag: string): Promise<number> {
    this.#state.generation += 1
    return this.#adapter.invalidateTag(`${this.#prefix}${tag}`)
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
    const generation = this.#state.generation
    const entry = await this.#adapter.get(full)

    if (entry !== undefined) {
      if (!isStale(entry, Date.now())) {
        this.#state.hits += 1
        return entry.value as T
      }

      this.#state.stale += 1
      void this.#refresh(full, factory, options, generation)
      return entry.value as T
    }

    const pending = this.#state.inFlight.get(full)
    if (pending !== undefined) {
      this.#state.coalesced += 1
      return pending as Promise<T>
    }

    this.#state.misses += 1
    const running = this.#produce(full, factory, options, generation)
    this.#state.inFlight.set(full, running)

    try {
      return await running
    } finally {
      this.#state.inFlight.delete(full)
    }
  }

  /** Hit and miss counters since construction. */
  stats(): CacheStats {
    return {
      hits: this.#state.hits,
      misses: this.#state.misses,
      stale: this.#state.stale,
      coalesced: this.#state.coalesced,
    }
  }

  /** Reports whether the cache is reachable. Contributes to the readiness probe. */
  async onHealthCheck(): Promise<boolean> {
    const probe = `${this.#prefix}__health__:${randomUUID()}`
    await this.#adapter.set(probe, 1, { ttlMs: 1_000 })
    const read = await this.#adapter.get(probe)
    await this.#adapter.delete(probe)
    return read?.value === 1
  }

  async #produce<T>(
    full: string,
    factory: () => Promise<T> | T,
    options: GetOrSetOptions,
    generation: number,
  ): Promise<T> {
    const value = await factory()
    if (this.#state.generation === generation) {
      await this.#adapter.set(full, value, this.#withDefaults(options))
    }
    return value
  }

  async #refresh<T>(
    full: string,
    factory: () => Promise<T> | T,
    options: GetOrSetOptions,
    generation: number,
  ): Promise<void> {
    if (this.#state.refreshing.has(full) || this.#state.inFlight.has(full)) return

    this.#state.refreshing.add(full)
    try {
      await this.#produce(full, factory, options, generation)
    } catch (error) {
      this.#onRefreshError?.(full, error)
    } finally {
      this.#state.refreshing.delete(full)
    }
  }

  #withDefaults(options: CacheSetOptions): CacheSetOptions {
    const ttlMs = options.ttlMs ?? this.#defaultTtlMs
    const tags =
      options.tags === undefined
        ? undefined
        : this.#prefix === ""
          ? [...options.tags]
          : options.tags.map((tag) => `${this.#prefix}${tag}`)
    return {
      ...(ttlMs === undefined ? {} : { ttlMs }),
      ...(options.staleWhileRevalidateMs === undefined
        ? {}
        : { staleWhileRevalidateMs: options.staleWhileRevalidateMs }),
      ...(tags === undefined ? {} : { tags }),
    }
  }

  #key(key: string): string {
    return `${this.#prefix}${key}`
  }
}

/** The application-wide cache. */
export const CACHE: Token<CacheManager> = token<CacheManager>("Cache")

/**
 * The cache namespaced to the current tenant.
 *
 * Tenant-scoped, so a key written while serving one customer is unreachable while serving
 * another.
 */
export const TENANT_CACHE: Token<CacheManager> = token<CacheManager>("TenantCache")
