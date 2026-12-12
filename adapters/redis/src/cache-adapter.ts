import type { CacheAdapter, CacheEntry, CacheSetOptions } from "@latticejs/data"
import { RedisClient, type RedisClientOptions } from "./client.js"
import { asNumber, asString } from "./resp.js"

export interface RedisCacheOptions extends RedisClientOptions {
  /** Prefix for every key this adapter writes. Defaults to `lattice:cache:`. */
  keyPrefix?: string
}

const INVALIDATE_TAG = `
local keys = redis.call('SMEMBERS', KEYS[1])
local removed = 0
for i = 1, #keys do
  removed = removed + redis.call('DEL', keys[i])
end
redis.call('DEL', KEYS[1])
return removed
`

const TAG_ADD = `
redis.call('SADD', KEYS[1], ARGV[1])
local ttl = tonumber(ARGV[2])
if ttl and ttl > 0 then
  local cur = redis.call('PTTL', KEYS[1])
  if cur < ttl then
    redis.call('PEXPIRE', KEYS[1], ttl)
  end
else
  redis.call('PERSIST', KEYS[1])
end
return 1
`

function escapeGlob(input: string): string {
  return input.replace(/[\\*?[\]]/g, "\\$&")
}

interface StoredEntry {
  value: unknown
  expiresAt: number | null
  freshUntil: number | null
  tags: readonly string[]
  storedAt: number
}

/**
 * Redis-backed cache, implementing the same `CacheAdapter` contract as the in-memory one —
 * `CacheModule.forRoot({ adapter: new RedisCacheAdapter(...) })` and nothing else changes.
 *
 * Entries are JSON with their timing carried in-band, so stale-while-revalidate works the
 * same as in memory; Redis's own PX expiry acts as the hard eviction at `expiresAt`. Tags
 * are sets (`tag:{name}` → member keys), invalidated with one pipelined pass.
 */
export class RedisCacheAdapter implements CacheAdapter {
  readonly name = "redis"
  readonly #client: RedisClient
  readonly #ownsClient: boolean
  readonly #prefix: string

  constructor(options: RedisCacheOptions = {}, client?: RedisClient) {
    this.#client = client ?? new RedisClient(options)
    this.#ownsClient = client === undefined
    this.#prefix = options.keyPrefix ?? "lattice:cache:"
  }

  /** The underlying client, for health checks and diagnostics. */
  get client(): RedisClient {
    return this.#client
  }

  async get(key: string): Promise<CacheEntry | undefined> {
    const raw = asString(await this.#client.command("GET", this.#key(key)))
    if (raw === null) return undefined

    let stored: StoredEntry
    try {
      stored = JSON.parse(raw) as StoredEntry
    } catch {
      return undefined
    }
    if (typeof stored !== "object" || stored === null) return undefined

    const now = Date.now()

    if (stored.expiresAt !== null && stored.expiresAt <= now) {
      await this.delete(key)
      return undefined
    }

    return {
      value: stored.value,
      expiresAt: stored.expiresAt ?? undefined,
      freshUntil: stored.freshUntil ?? undefined,
      tags: stored.tags,
      storedAt: stored.storedAt,
    }
  }

  async set(key: string, value: unknown, options: CacheSetOptions): Promise<void> {
    const now = Date.now()
    const stale = options.staleWhileRevalidateMs ?? 0
    const expiresAt = options.ttlMs === undefined ? null : now + options.ttlMs + stale
    const freshUntil = options.ttlMs === undefined ? null : now + options.ttlMs

    const full = this.#key(key)
    const ttlMs = expiresAt === null ? null : expiresAt - now
    if (ttlMs !== null && ttlMs <= 0) {
      await this.#client.command("DEL", full)
      return
    }

    const stored: StoredEntry = {
      value,
      expiresAt,
      freshUntil,
      tags: options.tags ?? [],
      storedAt: now,
    }

    await this.#client.command(
      ...(ttlMs === null
        ? (["SET", full, JSON.stringify(stored)] as const)
        : (["SET", full, JSON.stringify(stored), "PX", ttlMs] as const)),
    )

    for (const tag of stored.tags) {
      await this.#client.evalScript(TAG_ADD, [this.#tagKey(tag)], [full, ttlMs ?? 0])
    }
  }

  async delete(key: string): Promise<boolean> {
    return asNumber(await this.#client.command("DEL", this.#key(key))) > 0
  }

  async clear(prefix?: string): Promise<number> {
    const pattern = `${escapeGlob(this.#prefix)}d:${escapeGlob(prefix ?? "")}*`
    let removed = 0
    let cursor = "0"

    do {
      const reply = await this.#client.command("SCAN", cursor, "MATCH", pattern, "COUNT", 500)
      if (!Array.isArray(reply)) break

      cursor = asString(reply[0] ?? null) ?? "0"
      const keys = (Array.isArray(reply[1]) ? reply[1] : [])
        .map((entry) => asString(entry))
        .filter((entry): entry is string => entry !== null)

      if (keys.length > 0) {
        removed += asNumber(await this.#client.command("DEL", ...keys))
      }
    } while (cursor !== "0")

    return removed
  }

  async invalidateTag(tag: string): Promise<number> {
    // One atomic pass: read-members-then-delete from the client leaves a window where a
    // concurrent set() survives its own tag's invalidation.
    const reply = await this.#client.evalScript(INVALIDATE_TAG, [this.#tagKey(tag)], [])
    return asNumber(reply)
  }

  async size(): Promise<number> {
    let count = 0
    let cursor = "0"
    const pattern = `${escapeGlob(this.#prefix)}d:*`

    do {
      const reply = await this.#client.command("SCAN", cursor, "MATCH", pattern, "COUNT", 500)
      if (!Array.isArray(reply)) break
      cursor = asString(reply[0] ?? null) ?? "0"
      count += Array.isArray(reply[1]) ? reply[1].length : 0
    } while (cursor !== "0")

    return count
  }

  async close(): Promise<void> {
    if (this.#ownsClient) {
      await this.#client.close()
    }
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.close()
  }

  /** Reports whether Redis answers. Contributes to the readiness probe. */
  async onHealthCheck(): Promise<boolean> {
    return this.#client.ping()
  }

  #key(key: string): string {
    return `${this.#prefix}d:${key}`
  }

  #tagKey(tag: string): string {
    return `${this.#prefix}t:${tag}`
  }
}
