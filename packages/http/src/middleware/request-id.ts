import type { Correlation } from "@latticejs/core"
import { type NamedStage, named } from "../pipeline/stage.js"

export interface RequestIdOptions {
  /** Header carrying an inbound request id. */
  header?: string
  /** Whether to echo the id back on the response. */
  echo?: boolean
  /** Whether to trust an inbound id rather than always generating one. */
  trustInbound?: boolean
}

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/

/**
 * Extracts correlation identifiers from inbound headers.
 *
 * Honours W3C `traceparent` so a trace started upstream continues through this service
 * instead of restarting. Called by the transport before any stage runs, which is why
 * `logger.info("...")` inside a handler already carries `traceId` without anyone passing it.
 */
export function readCorrelation(
  headers: Readonly<Record<string, string | undefined>>,
  options: RequestIdOptions = {},
): Partial<Correlation> | undefined {
  const traceparent = headers["traceparent"]
  const inbound =
    options.trustInbound === false
      ? undefined
      : headers[(options.header ?? "x-request-id").toLowerCase()]

  // The common case — no inbound correlation at all — allocates nothing.
  if (traceparent === undefined && inbound === undefined) return undefined

  const correlation: { requestId?: string; traceId?: string; spanId?: string } = {}

  const parsed = traceparent === undefined ? null : TRACEPARENT.exec(traceparent)
  if (parsed !== null) {
    correlation.traceId = parsed[1] as string
    correlation.spanId = parsed[2] as string
  }

  if (inbound !== undefined && inbound.length > 0 && inbound.length <= 200) {
    correlation.requestId = inbound
  }

  return correlation
}

/**
 * Echoes the correlation id back to the caller.
 *
 * On by default. The id itself is always generated — this stage only controls whether the
 * client gets to see it, which is what makes a support ticket traceable to a log line.
 */
export function requestId(options: RequestIdOptions = {}): NamedStage {
  const header = options.header ?? "x-request-id"
  const echo = options.echo ?? true

  return named("requestId", async (context, next) => {
    if (echo) context.response.header(header, context.requestId)
    return next()
  })
}
