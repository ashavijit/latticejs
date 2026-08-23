import { RequestTimeout } from "../errors/http-errors.js"
import { ABORT_CONTROLLER, TIMED_OUT } from "../internal/keys.js"
import { type NamedStage, named } from "../pipeline/stage.js"

export interface TimeoutOptions {
  /** Deadline in milliseconds. */
  ms?: number
  /** Message returned to the caller when the deadline elapses. */
  message?: string
}

/**
 * Fails a request that outruns its deadline.
 *
 * Aborts `ctx.signal` as well as rejecting, so a database driver or `fetch` that was given
 * the signal stops doing work rather than continuing on behalf of a caller who has already
 * been answered.
 *
 * @throws {RequestTimeout} When the handler has not finished within `ms`.
 */
export function timeout(options: TimeoutOptions = {}): NamedStage {
  const ms = options.ms ?? 30_000

  return named("timeout", async (context, next) => {
    const controller = context.state.get(ABORT_CONTROLLER) as AbortController | undefined

    let timer: NodeJS.Timeout | undefined

    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        context.state.set(TIMED_OUT, true)
        controller?.abort(new RequestTimeout(options.message))
        reject(new RequestTimeout(options.message, { details: { timeoutMs: ms } }))
      }, ms)
      timer.unref?.()
    })

    // The race loser keeps running after a timeout wins. Its eventual rejection has to be
    // observed somewhere, or Node reports an unhandled rejection — which in a deployment
    // running with --unhandled-rejections=strict kills the process over a request that was
    // already answered with a 408.
    const downstream = Promise.resolve(next())
    void downstream.catch(() => undefined)

    try {
      return await Promise.race([downstream, deadline])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  })
}
