import { RedisClient, type RedisClientOptions } from "./client.js"
import { asNumber } from "./resp.js"

/**
 * Structurally identical to `@latticejs/http`'s `RateLimitVerdict` — declared here rather
 * than imported so a rate-limit store does not drag the whole http package into a Redis
 * adapter. TypeScript's structural typing makes the two interchangeable.
 */
export interface RateLimitVerdict {
  readonly allowed: boolean
  readonly limit: number
  readonly remaining: number
  readonly resetAt: number
}

export interface RedisRateLimitOptions extends RedisClientOptions {
  limit?: number
  windowMs?: number
  strategy?: "fixed-window" | "token-bucket"
  /** Prefix for counter keys. Defaults to `lattice:rl:`. */
  keyPrefix?: string
  /**
   * What to do when Redis is unreachable: `"allow"` (default) or `"deny"`.
   *
   * Failing open trades brief over-admission for availability; failing closed turns a Redis
   * blip into a full outage of every rate-limited endpoint. Pick per threat model.
   */
  onUnavailable?: "allow" | "deny"
}

/*
 * Both scripts are atomic in Redis, which is the entire point: INCR-then-EXPIRE from the
 * client races under concurrency, and a token bucket read-modify-write from two instances
 * double-spends. `now` is passed in rather than read via TIME so the scripts stay pure
 * functions of their inputs.
 */
const FIXED_WINDOW = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {count, ttl}
`

const TOKEN_BUCKET = `
local tokens = tonumber(redis.call('HGET', KEYS[1], 't') or ARGV[1])
local updated = tonumber(redis.call('HGET', KEYS[1], 'u') or ARGV[3])
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local refilled = math.min(limit, tokens + ((now - updated) * limit / window))
local allowed = 0
if refilled >= 1 then
  allowed = 1
  refilled = refilled - 1
end
redis.call('HSET', KEYS[1], 't', refilled, 'u', now)
redis.call('PEXPIRE', KEYS[1], window * 2)
return {allowed, math.floor(refilled)}
`

/**
 * A shared rate-limit store: every instance of the application draws from one budget.
 *
 * The in-memory store is correct for one process; behind two instances it silently doubles
 * every limit. This is the store to hand `rateLimit({ store })` the moment there is a load
 * balancer in front.
 */
export class RedisRateLimitStore {
  readonly #client: RedisClient
  readonly #limit: number
  readonly #windowMs: number
  readonly #tokenBucket: boolean
  readonly #prefix: string
  readonly #onUnavailable: "allow" | "deny"

  constructor(options: RedisRateLimitOptions = {}, client?: RedisClient) {
    this.#client = client ?? new RedisClient(options)
    this.#limit = options.limit ?? 100
    this.#windowMs = options.windowMs ?? 60_000
    this.#tokenBucket = options.strategy === "token-bucket"
    this.#prefix = options.keyPrefix ?? "lattice:rl:"
    this.#onUnavailable = options.onUnavailable ?? "allow"
  }

  async consume(key: string, cost: number, now: number): Promise<RateLimitVerdict> {
    try {
      return this.#tokenBucket
        ? await this.#consumeTokenBucket(key, now)
        : await this.#consumeFixedWindow(key, cost, now)
    } catch {
      const allowed = this.#onUnavailable === "allow"
      return { allowed, limit: this.#limit, remaining: allowed ? this.#limit : 0, resetAt: now }
    }
  }

  async reset(key: string): Promise<void> {
    await this.#client.command("DEL", `${this.#prefix}${key}`)
  }

  async close(): Promise<void> {
    await this.#client.close()
  }

  async #consumeFixedWindow(key: string, cost: number, now: number): Promise<RateLimitVerdict> {
    const reply = await this.#client.command(
      "EVAL",
      FIXED_WINDOW,
      1,
      `${this.#prefix}${key}`,
      this.#windowMs,
    )

    const [count, ttl] = Array.isArray(reply) ? reply : [0, this.#windowMs]
    const used = asNumber(count ?? 0)
    const resetAt = now + Math.max(0, asNumber(ttl ?? this.#windowMs, this.#windowMs))

    return {
      allowed: used <= this.#limit - (cost - 1),
      limit: this.#limit,
      remaining: Math.max(0, this.#limit - used),
      resetAt,
    }
  }

  async #consumeTokenBucket(key: string, now: number): Promise<RateLimitVerdict> {
    const reply = await this.#client.command(
      "EVAL",
      TOKEN_BUCKET,
      1,
      `${this.#prefix}${key}`,
      this.#limit,
      this.#windowMs,
      now,
    )

    const [allowed, remaining] = Array.isArray(reply) ? reply : [0, 0]

    return {
      allowed: asNumber(allowed ?? 0) === 1,
      limit: this.#limit,
      remaining: asNumber(remaining ?? 0),
      resetAt: now + Math.ceil(this.#windowMs / this.#limit),
    }
  }
}
