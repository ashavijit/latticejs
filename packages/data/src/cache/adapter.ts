import { type Token, token } from "latticejs-core"

/** A stored value together with what the cache knows about it. */
export interface CacheEntry<T = unknown> {
  readonly value: T
  /** Epoch milliseconds after which the entry is gone. `undefined` never expires. */
  readonly expiresAt: number | undefined
  /**
   * Epoch milliseconds until which the value is fresh.
   *
   * Between `freshUntil` and `expiresAt` the entry is still served, but a refresh is due.
   * Equal to `expiresAt` unless stale-while-revalidate is configured.
   */
  readonly freshUntil: number | undefined
  /** Labels this entry can be invalidated by. */
  readonly tags: readonly string[]
  /** Epoch milliseconds the entry was written. */
  readonly storedAt: number
}

export interface CacheSetOptions {
  /** How long the value stays fresh, in milliseconds. */
  ttlMs?: number
  /**
   * Extra time past `ttlMs` during which the value is still served while it refreshes.
   *
   * Turns a cold key under load from a latency spike into a stale read.
   */
  staleWhileRevalidateMs?: number
  /** Labels for bulk invalidation. */
  tags?: readonly string[]
}

/**
 * Where cached values live.
 *
 * The in-memory adapter is the default and is correct for a single process. Redis and
 * friends implement this same interface as adapters, so nothing above it changes when a
 * deployment grows a second instance.
 */
export interface CacheAdapter {
  readonly name: string
  get(key: string): Promise<CacheEntry | undefined>
  set(key: string, value: unknown, options: CacheSetOptions): Promise<void>
  delete(key: string): Promise<boolean>
  /** Removes every key under a prefix, or everything when no prefix is given. */
  clear(prefix?: string): Promise<number>
  /** Removes every entry carrying a tag. Returns how many were removed. */
  invalidateTag(tag: string): Promise<number>
  /** Number of entries held. Used by metrics and `lattice doctor`. */
  size(): Promise<number>
  /** Releases timers and connections. */
  close?(): Promise<void>
}

/** Token the active cache adapter binds to. */
export const CACHE_ADAPTER: Token<CacheAdapter> = token<CacheAdapter>("CacheAdapter")

/** Reports whether an entry is past its expiry and must not be served. */
export function isExpired(entry: CacheEntry, now: number): boolean {
  return entry.expiresAt !== undefined && entry.expiresAt <= now
}

/** Reports whether an entry is still servable but due for a refresh. */
export function isStale(entry: CacheEntry, now: number): boolean {
  return entry.freshUntil !== undefined && entry.freshUntil <= now
}
