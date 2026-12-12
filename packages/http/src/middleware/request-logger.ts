import type { HttpContext } from "../context/http-context.js"
import { defaultSuccessStatus } from "../http/status.js"
import { type NamedStage, named } from "../pipeline/stage.js"

export interface RequestLoggerOptions {
  /** Paths that should not be logged. Health probes belong here. */
  ignore?: readonly (string | RegExp)[]
  /** Request headers worth recording. Sensitive names are redacted by the logger. */
  headers?: readonly string[]
  /** Log a request line on the way in as well as on the way out. */
  logStart?: boolean
  /** Duration above which a completed request is logged at `warn`. */
  slowMs?: number
}

/**
 * Writes one structured line per completed request.
 *
 * The record already carries `requestId` and `traceId` from the context logger, so the line
 * joins to everything the handler logged without any correlation work at the call sites.
 *
 * Failures are logged here and rethrown: the pipeline still turns them into a response, but
 * the access log records the outcome rather than going silent on the interesting cases.
 */
export function requestLogger(options: RequestLoggerOptions = {}): NamedStage {
  const ignore = options.ignore ?? ["/health", /^\/health\//]
  const slowMs = options.slowMs ?? 1_000

  const skipped = (path: string): boolean =>
    ignore.some((entry) => {
      if (typeof entry === "string") return entry === path
      entry.lastIndex = 0
      return entry.test(path)
    })

  return named("requestLogger", async (context, next) => {
    const { request, response, logger } = context
    if (skipped(request.path)) return next()

    const started = process.hrtime.bigint()
    const base = {
      method: request.method,
      path: request.path,
      ip: request.ip,
      ...(context.tenant === undefined ? {} : { tenant: context.tenant.id }),
      ...collectHeaders(context, options.headers),
    }

    if (options.logStart === true) logger.info("Request received", base)

    try {
      const result = await next()
      const durationMs = elapsed(started)
      const explicit = (response as { statusExplicit?: boolean }).statusExplicit === true
      const status =
        response.sent || explicit || response.statusCode !== 200
          ? response.statusCode
          : defaultSuccessStatus(request.method, result)
      const fields = {
        ...base,
        status,
        durationMs,
        route: context.route?.pattern ?? null,
      }

      if (durationMs >= slowMs) {
        logger.warn("Request completed slowly", fields)
      } else {
        logger.info("Request completed", fields)
      }

      return result
    } catch (error) {
      logger.error("Request failed", {
        ...base,
        durationMs: elapsed(started),
        route: context.route?.pattern ?? null,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  })
}

function elapsed(started: bigint): number {
  return Number(process.hrtime.bigint() - started) / 1_000_000
}

function collectHeaders(
  context: HttpContext,
  names: readonly string[] | undefined,
): Record<string, string | undefined> {
  if (names === undefined || names.length === 0) return {}

  const collected: Record<string, string | undefined> = {}
  for (const name of names) collected[name] = context.request.header(name)
  return collected
}
