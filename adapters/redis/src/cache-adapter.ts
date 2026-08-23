import type { CacheAdapter, CacheEntry, CacheSetOptions } from "@latticejs/data"
import { RedisClient, type RedisClientOptions } from "./client.js"
import { asNumber, asString } from "./resp.js"

export interface RedisCacheOptions extends RedisClientOptions {
  /** Prefix for every key this adapter writes. Defaults to `lattice:cache:`. */
  keyPrefix?: string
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
  readonly #prefix: string

  constructor(options: RedisCacheOptions = {}, client?: RedisClient) {
    this.#client = client ?? new RedisClient(options)
    this.#prefix = options.keyPrefix ?? "lattice:cache:"
  }

  /** The underlying client, for health checks and diagnostics. */
  get client(): RedisClient {
    return this.#client
  }

  async get(key: string): Promise<CacheEntry | undefined> {
    const raw = asString(await this.#client.command("GET", this.#key(key)))
    if (raw === null) return undefined

    const stored = JSON.parse(raw) as StoredEntry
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

    const stored: StoredEntry = {
      value,
      expiresAt,
      freshUntil,
      tags: options.tags ?? [],
      storedAt: now,
    }

    const full = this.#key(key)
    const commands: (string | number)[][] = [
      expiresAt === null
        ? ["SET", full, JSON.stringify(stored)]
        : ["SET", full, JSON.stringify(stored), "PX", expiresAt - now],
    ]

    for (const tag of stored.tags) {
      commands.push(["SADD", this.#tagKey(tag), full])
      if (expiresAt !== null) commands.push(["PEXPIRE", this.#tagKey(tag), expiresAt - now])
    }

    await this.#client.pipeline(commands)
  }

  async delete(key: string): Promise<boolean> {
    return asNumber(await this.#client.command("DEL", this.#key(key))) > 0
  }

  async clear(prefix?: string): Promise<number> {
    const pattern = `${this.#prefix}${prefix ?? ""}*`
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
    const members = await this.#client.command("SMEMBERS", this.#tagKey(tag))
    const keys = (Array.isArray(members) ? members : [])
      .map((entry) => asString(entry))
      .filter((entry): entry is string => entry !== null)

    if (keys.length === 0) {
      await this.#client.command("DEL", this.#tagKey(tag))
      return 0
    }

    const removed = asNumber(await this.#client.command("DEL", ...keys))
    await this.#client.command("DEL", this.#tagKey(tag))
    return removed
  }

  async size(): Promise<number> {
    let count = 0
    let cursor = "0"

    do {
      const reply = await this.#client.command(
        "SCAN",
        cursor,
        "MATCH",
        `${this.#prefix}*`,
        "COUNT",
        500,
      )
      if (!Array.isArray(reply)) break
      cursor = asString(reply[0] ?? null) ?? "0"
      count += Array.isArray(reply[1]) ? reply[1].length : 0
    } while (cursor !== "0")

    return count
  }

  async close(): Promise<void> {
    await this.#client.close()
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
    return `${this.#prefix}${key}`
  }

  #tagKey(tag: string): string {
    return `${this.#prefix}tag:{${tag}}`
  }
}
