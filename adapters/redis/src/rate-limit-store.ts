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
local window = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local ttl = redis.call('PTTL', KEYS[1])
if current > 0 and ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], window)
  ttl = window
end
if current + cost > limit then
  if ttl < 0 then ttl = window end
  return {0, current, ttl}
end
local next = redis.call('INCRBY', KEYS[1], cost)
if next == cost or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], window)
  ttl = window
end
return {1, next, ttl}
`

const TOKEN_BUCKET = `
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local tokens = tonumber(redis.call('HGET', KEYS[1], 't') or ARGV[1])
local updated = tonumber(redis.call('HGET', KEYS[1], 'u') or ARGV[3])
local elapsed = math.max(0, now - updated)
local refilled = math.min(limit, tokens + (elapsed * limit / window))
local allowed = 0
if refilled >= cost then
  allowed = 1
  refilled = refilled - cost
end
local nextUpdated = math.max(updated, now)
redis.call('HSET', KEYS[1], 't', refilled, 'u', nextUpdated)
redis.call('PEXPIRE', KEYS[1], window * 2)
local deficit = math.max(0, cost - refilled)
local waitMs = math.ceil(deficit * window / limit)
return {allowed, math.floor(refilled), waitMs}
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
  readonly #ownsClient: boolean
  readonly #limit: number
  readonly #windowMs: number
  readonly #tokenBucket: boolean
  readonly #prefix: string
  readonly #onUnavailable: "allow" | "deny"

  constructor(options: RedisRateLimitOptions = {}, client?: RedisClient) {
    const limit = options.limit ?? 100
    const windowMs = options.windowMs ?? 60_000
    if (!Number.isFinite(limit) || limit <= 0) {
      throw new RangeError(
        `RedisRateLimitStore limit must be a positive finite number, got ${limit}.`,
      )
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError(
        `RedisRateLimitStore windowMs must be a positive finite number, got ${windowMs}.`,
      )
    }

    this.#client = client ?? new RedisClient(options)
    this.#ownsClient = client === undefined
    this.#limit = limit
    this.#windowMs = windowMs
    this.#tokenBucket = options.strategy === "token-bucket"
    this.#prefix = options.keyPrefix ?? "lattice:rl:"
    this.#onUnavailable = options.onUnavailable ?? "allow"
  }

  async consume(key: string, cost: number, now: number): Promise<RateLimitVerdict> {
    const effectiveCost = Number.isFinite(cost) && cost > 0 ? cost : 1
    try {
      return this.#tokenBucket
        ? await this.#consumeTokenBucket(key, effectiveCost, now)
        : await this.#consumeFixedWindow(key, effectiveCost, now)
    } catch {
      const allowed = this.#onUnavailable === "allow"
      return { allowed, limit: this.#limit, remaining: allowed ? this.#limit : 0, resetAt: now }
    }
  }

  async reset(key: string): Promise<void> {
    await this.#client.command("DEL", `${this.#prefix}${key}`)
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

  async #consumeFixedWindow(key: string, cost: number, now: number): Promise<RateLimitVerdict> {
    const reply = await this.#client.evalScript(
      FIXED_WINDOW,
      [`${this.#prefix}${key}`],
      [this.#windowMs, this.#limit, Math.trunc(cost)],
    )

    const [allowed, count, ttl] = Array.isArray(reply) ? reply : [0, 0, this.#windowMs]
    const used = asNumber(count ?? 0)
    const resetAt = now + Math.max(0, asNumber(ttl ?? this.#windowMs, this.#windowMs))

    return {
      allowed: asNumber(allowed ?? 0) === 1,
      limit: this.#limit,
      remaining: Math.max(0, this.#limit - used),
      resetAt,
    }
  }

  async #consumeTokenBucket(key: string, cost: number, now: number): Promise<RateLimitVerdict> {
    const reply = await this.#client.evalScript(
      TOKEN_BUCKET,
      [`${this.#prefix}${key}`],
      [this.#limit, this.#windowMs, now, cost],
    )

    const [allowed, remaining, waitMs] = Array.isArray(reply) ? reply : [0, 0, 0]
    const wait = asNumber(waitMs ?? 0)

    return {
      allowed: asNumber(allowed ?? 0) === 1,
      limit: this.#limit,
      remaining: asNumber(remaining ?? 0),
      resetAt: now + (wait > 0 ? wait : Math.ceil((cost * this.#windowMs) / this.#limit)),
    }
  }
}
