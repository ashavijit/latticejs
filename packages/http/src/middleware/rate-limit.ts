import type { HttpContext } from "../context/http-context.js"
import { TooManyRequests } from "../errors/http-errors.js"
import { type NamedStage, named } from "../pipeline/stage.js"

/** Outcome of consuming one unit of quota. */
export interface RateLimitVerdict {
  readonly allowed: boolean
  readonly limit: number
  readonly remaining: number
  /** Epoch milliseconds when the caller regains quota. */
  readonly resetAt: number
}

/**
 * Where counters live.
 *
 * The in-memory store is correct for a single process. Behind more than one instance, use a
 * shared store or every instance will independently allow the full limit.
 */
export interface RateLimitStore {
  consume(key: string, cost: number, now: number): RateLimitVerdict | Promise<RateLimitVerdict>
  reset(key: string): void | Promise<void>
}

export interface RateLimitOptions {
  /** Requests allowed per window. */
  limit?: number
  /** Window length in milliseconds. */
  windowMs?: number
  /** Algorithm. Token bucket smooths bursts; fixed window is simpler to reason about. */
  strategy?: "fixed-window" | "token-bucket"
  /** What identifies a caller. Defaults to tenant + IP. */
  key?: (context: HttpContext) => string
  /** Requests that should not count against the limit. */
  skip?: (context: HttpContext) => boolean | Promise<boolean>
  /** Emit `RateLimit-*` headers on every response, not just rejections. */
  headers?: boolean
  /** Maximum distinct keys tracked by the default in-memory store. Defaults to 100,000. */
  maxEntries?: number
  store?: RateLimitStore
}

interface Bucket {
  tokens: number
  updatedAt: number
}

/**
 * A single-process store.
 *
 * Entries are swept lazily on access and by a timer, so an endpoint hit by many distinct keys
 * cannot grow the map without bound.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  readonly #buckets = new Map<string, Bucket>()
  readonly #limit: number
  readonly #windowMs: number
  readonly #tokenBucket: boolean
  readonly #maxEntries: number
  readonly #sweeper: NodeJS.Timeout

  constructor(
    limit: number,
    windowMs: number,
    strategy: "fixed-window" | "token-bucket",
    maxEntries = 100_000,
  ) {
    this.#limit = Math.max(0, limit)
    this.#windowMs = windowMs
    this.#tokenBucket = strategy === "token-bucket"
    this.#maxEntries = Math.max(1, maxEntries)

    this.#sweeper = setInterval(() => this.#sweep(), Math.max(windowMs, 30_000))
    this.#sweeper.unref?.()
  }

  consume(key: string, cost: number, now: number): RateLimitVerdict {
    const bucket = this.#buckets.get(key)

    if (bucket === undefined) {
      if (this.#limit < cost) {
        return {
          allowed: false,
          limit: this.#limit,
          remaining: 0,
          resetAt: now + this.#windowMs,
        }
      }

      this.#ensureCapacity()
      const remaining = this.#limit - cost
      this.#buckets.set(key, { tokens: remaining, updatedAt: now })
      return {
        allowed: true,
        limit: this.#limit,
        remaining,
        resetAt: now + this.#windowMs,
      }
    }

    const elapsed = Math.max(0, now - bucket.updatedAt)

    if (this.#tokenBucket) {
      const refilled =
        this.#limit <= 0
          ? 0
          : Math.min(this.#limit, bucket.tokens + (elapsed * this.#limit) / this.#windowMs)
      bucket.updatedAt = now

      if (refilled < cost) {
        bucket.tokens = refilled
        const deficit = cost - refilled
        const retryMs =
          this.#limit <= 0 ? this.#windowMs : Math.ceil((deficit * this.#windowMs) / this.#limit)
        return {
          allowed: false,
          limit: this.#limit,
          remaining: 0,
          resetAt: now + retryMs,
        }
      }

      bucket.tokens = refilled - cost
      return {
        allowed: true,
        limit: this.#limit,
        remaining: Math.floor(bucket.tokens),
        resetAt: now + this.#windowMs,
      }
    }

    if (elapsed >= this.#windowMs) {
      bucket.updatedAt = now
      if (this.#limit < cost) {
        bucket.tokens = 0
        return {
          allowed: false,
          limit: this.#limit,
          remaining: 0,
          resetAt: now + this.#windowMs,
        }
      }
      bucket.tokens = this.#limit - cost
      return {
        allowed: true,
        limit: this.#limit,
        remaining: bucket.tokens,
        resetAt: now + this.#windowMs,
      }
    }

    const resetAt = bucket.updatedAt + this.#windowMs

    if (bucket.tokens < cost) {
      return { allowed: false, limit: this.#limit, remaining: 0, resetAt }
    }

    bucket.tokens -= cost
    return { allowed: true, limit: this.#limit, remaining: bucket.tokens, resetAt }
  }

  reset(key: string): void {
    this.#buckets.delete(key)
  }

  /** Stops the sweep timer. Called during shutdown. */
  close(): void {
    clearInterval(this.#sweeper)
    this.#buckets.clear()
  }

  #ensureCapacity(): void {
    if (this.#buckets.size < this.#maxEntries) return
    this.#sweep()
    while (this.#buckets.size >= this.#maxEntries) {
      const oldest = this.#buckets.keys().next().value
      if (oldest === undefined) break
      this.#buckets.delete(oldest)
    }
  }

  #sweep(): void {
    const cutoff = Date.now() - this.#windowMs * 2
    for (const [key, bucket] of this.#buckets) {
      if (bucket.updatedAt < cutoff) this.#buckets.delete(key)
    }
  }
}

/**
 * Rejects callers that exceed their quota.
 *
 * Keyed by tenant and client address by default, so one customer's traffic cannot exhaust
 * another's allowance in a multi-tenant deployment.
 *
 * @throws {TooManyRequests} With a `Retry-After` header, when the quota is spent.
 */
export function rateLimit(options: RateLimitOptions = {}): NamedStage {
  const limit = options.limit ?? 100
  const windowMs = options.windowMs ?? 60_000
  const strategy = options.strategy ?? "fixed-window"
  const store =
    options.store ?? new MemoryRateLimitStore(limit, windowMs, strategy, options.maxEntries)
  const keyOf = options.key ?? defaultKey
  const emitHeaders = options.headers ?? true

  return named("rateLimit", async (context, next) => {
    if (options.skip !== undefined && (await options.skip(context))) return next()

    const now = Date.now()
    const verdict = await store.consume(keyOf(context), 1, now)
    const resetSeconds = Math.max(0, Math.ceil((verdict.resetAt - now) / 1000))

    if (emitHeaders) {
      context.response
        .header("ratelimit-limit", String(verdict.limit))
        .header("ratelimit-remaining", String(Math.max(0, verdict.remaining)))
        .header("ratelimit-reset", String(resetSeconds))
    }

    if (!verdict.allowed) {
      throw new TooManyRequests(Math.max(1, resetSeconds))
    }

    return next()
  })
}

function defaultKey(context: HttpContext): string {
  const tenant = context.tenant?.id ?? "-"
  return `${tenant}:${context.request.ip}`
}
