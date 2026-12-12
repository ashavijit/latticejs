import { type CacheAdapter, type CacheEntry, type CacheSetOptions, isExpired } from "./adapter.js"

export interface MemoryCacheOptions {
  /** Maximum entries retained. The least recently used is evicted past this. */
  maxEntries?: number
  /** How often expired entries are swept, in milliseconds. */
  sweepIntervalMs?: number
}

/**
 * An in-process cache with LRU eviction and tag invalidation.
 *
 * Bounded by construction: a cache that grows with every distinct key is a memory leak that
 * only shows up in production, so `maxEntries` has a default rather than being optional in
 * practice. Expired entries are dropped on read and swept on a timer, so a key that is never
 * read again still cannot pin its value forever.
 */
export class MemoryCacheAdapter implements CacheAdapter {
  readonly name = "memory"
  readonly #entries = new Map<string, CacheEntry>()
  readonly #byTag = new Map<string, Set<string>>()
  readonly #maxEntries: number
  readonly #sweeper: NodeJS.Timeout

  constructor(options: MemoryCacheOptions = {}) {
    this.#maxEntries = Math.max(1, options.maxEntries ?? 10_000)
    this.#sweeper = setInterval(
      () => this.#sweep(),
      Math.max(1_000, options.sweepIntervalMs ?? 60_000),
    )
    this.#sweeper.unref?.()
  }

  async get(key: string): Promise<CacheEntry | undefined> {
    const entry = this.#entries.get(key)
    if (entry === undefined) return undefined

    if (isExpired(entry, Date.now())) {
      this.#forget(key, entry)
      return undefined
    }

    this.#entries.delete(key)
    this.#entries.set(key, entry)
    return entry
  }

  async set(key: string, value: unknown, options: CacheSetOptions): Promise<void> {
    const existing = this.#entries.get(key)
    if (existing !== undefined) this.#forget(key, existing)

    const now = Date.now()
    const stale = Math.max(0, options.staleWhileRevalidateMs ?? 0)
    if (options.ttlMs !== undefined && options.ttlMs + stale <= 0) {
      return
    }

    const tags = options.tags === undefined ? [] : [...options.tags]
    const entry: CacheEntry = {
      value,
      expiresAt: options.ttlMs === undefined ? undefined : now + options.ttlMs + stale,
      freshUntil: options.ttlMs === undefined ? undefined : now + options.ttlMs,
      tags,
      storedAt: now,
    }

    this.#entries.set(key, entry)

    for (const tag of entry.tags) {
      const keys = this.#byTag.get(tag) ?? new Set<string>()
      keys.add(key)
      this.#byTag.set(tag, keys)
    }

    this.#evict()
  }

  async delete(key: string): Promise<boolean> {
    const entry = this.#entries.get(key)
    if (entry === undefined) return false
    this.#forget(key, entry)
    return true
  }

  async clear(prefix?: string): Promise<number> {
    if (prefix === undefined) {
      const count = this.#entries.size
      this.#entries.clear()
      this.#byTag.clear()
      return count
    }

    let removed = 0
    for (const [key, entry] of this.#entries) {
      if (!key.startsWith(prefix)) continue
      this.#forget(key, entry)
      removed += 1
    }
    return removed
  }

  async invalidateTag(tag: string): Promise<number> {
    const keys = this.#byTag.get(tag)
    if (keys === undefined) return 0

    let removed = 0
    for (const key of [...keys]) {
      const entry = this.#entries.get(key)
      if (entry === undefined) continue
      this.#forget(key, entry)
      removed += 1
    }

    this.#byTag.delete(tag)
    return removed
  }

  async size(): Promise<number> {
    return this.#entries.size
  }

  async close(): Promise<void> {
    clearInterval(this.#sweeper)
    this.#entries.clear()
    this.#byTag.clear()
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.close()
  }

  #forget(key: string, entry: CacheEntry): void {
    this.#entries.delete(key)
    this.#untag(key, entry)
  }

  #untag(key: string, entry: CacheEntry): void {
    for (const tag of entry.tags) {
      const keys = this.#byTag.get(tag)
      if (keys === undefined) continue
      keys.delete(key)
      if (keys.size === 0) this.#byTag.delete(tag)
    }
  }

  #evict(): void {
    if (this.#entries.size <= this.#maxEntries) return

    this.#sweep()

    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next()
      if (oldest.done === true) return
      const entry = this.#entries.get(oldest.value)
      if (entry === undefined) return
      this.#forget(oldest.value, entry)
    }
  }

  #sweep(): void {
    const now = Date.now()
    for (const [key, entry] of this.#entries) {
      if (isExpired(entry, now)) this.#forget(key, entry)
    }
  }
}
