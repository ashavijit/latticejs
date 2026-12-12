/** How delivery to one handler is retried. */
export interface RetryOptions {
  /** Total attempts, including the first. */
  attempts?: number
  /** Delay before retry `attempt` (1-based), in milliseconds. */
  delayMs?: (attempt: number) => number
}

export interface ResolvedRetry {
  readonly attempts: number
  readonly delayMs: (attempt: number) => number
}

/**
 * Default policy: three attempts, 50ms doubling to a 1s ceiling.
 *
 * Deliberately jitter-free so tests are deterministic; a deployment fanning out to a shared
 * dependency should supply its own `delayMs` with jitter.
 */
export const DEFAULT_RETRY: ResolvedRetry = {
  attempts: 3,
  delayMs: (attempt) => Math.min(1_000, 50 * 2 ** (attempt - 1)),
}

/** Fills a partial policy from a fallback, then the defaults. */
export function resolveRetry(options?: RetryOptions, fallback?: RetryOptions): ResolvedRetry {
  const rawAttempts = options?.attempts ?? fallback?.attempts ?? DEFAULT_RETRY.attempts
  const attempts = Number.isFinite(rawAttempts)
    ? Math.max(1, Math.floor(rawAttempts))
    : DEFAULT_RETRY.attempts
  return {
    attempts,
    delayMs: options?.delayMs ?? fallback?.delayMs ?? DEFAULT_RETRY.delayMs,
  }
}
