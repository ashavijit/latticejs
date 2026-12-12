import { currentContext } from "../context/storage.js"

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal"

/** Structured fields merged into a log record. Values must be JSON-serializable. */
export type LogFields = Record<string, unknown>

/**
 * The logging surface every part of the framework writes through.
 *
 * There is no `console.log` anywhere in LatticeJS: correlation ids are attached by the
 * logger, not by callers, which is what makes `logger.info("Payment created")` come out with
 * `requestId`, `traceId` and `service` already in place.
 */
export interface Logger {
  trace(message: string, fields?: LogFields): void
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  fatal(message: string, fields?: LogFields): void
  /** Returns a logger that merges `fields` into every record it writes. */
  child(fields: LogFields): Logger
}

const LEVELS: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
}

export interface LoggerOptions {
  level?: LogLevel
  /** Static fields on every record, typically `{ service }`. */
  base?: LogFields
  /** Where records go. Defaults to `process.stdout`. */
  sink?: (line: string) => void
  /** Human-readable output instead of NDJSON. Defaults to false. */
  pretty?: boolean
}

const REDACTED = "[redacted]"
const SENSITIVE =
  /(password|passwd|pwd|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|jwt|bearer)/i

/**
 * Creates the built-in structured logger.
 *
 * @example
 * ```ts
 * const logger = createLogger({ level: "info", base: { service: "payments" } })
 * logger.child({ requestId }).info("Payment created", { amount })
 * ```
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  return new StructuredLogger(
    options.sink ?? ((line: string) => process.stdout.write(`${line}\n`)),
    LEVELS[options.level ?? "info"],
    options.pretty ?? false,
    redact(options.base),
  )
}

/**
 * Class-based so the six level methods live on the prototype: `child()` is one object and
 * one merged-fields allocation. The previous closure-per-method shape allocated eight
 * closures per child — and a child is created for every request.
 */
class StructuredLogger implements Logger {
  readonly #sink: (line: string) => void
  readonly #threshold: number
  readonly #pretty: boolean
  readonly #base: LogFields

  constructor(sink: (line: string) => void, threshold: number, pretty: boolean, base: LogFields) {
    this.#sink = sink
    this.#threshold = threshold
    this.#pretty = pretty
    this.#base = base
  }

  trace(message: string, fields?: LogFields): void {
    this.#write("trace", message, fields)
  }

  debug(message: string, fields?: LogFields): void {
    this.#write("debug", message, fields)
  }

  info(message: string, fields?: LogFields): void {
    this.#write("info", message, fields)
  }

  warn(message: string, fields?: LogFields): void {
    this.#write("warn", message, fields)
  }

  error(message: string, fields?: LogFields): void {
    this.#write("error", message, fields)
  }

  fatal(message: string, fields?: LogFields): void {
    this.#write("fatal", message, fields)
  }

  child(fields: LogFields): Logger {
    return new StructuredLogger(this.#sink, this.#threshold, this.#pretty, {
      ...this.#base,
      ...redact(fields),
    })
  }

  #write(level: LogLevel, message: string, fields?: LogFields): void {
    if (LEVELS[level] < this.#threshold) return
    const record = {
      ...ambientFields(),
      ...this.#base,
      ...redact(fields),
      level,
      time: new Date().toISOString(),
      message,
    }
    this.#sink(this.#pretty ? format(record) : JSON.stringify(record))
  }
}

/** A logger that discards everything. Used in tests and by `--silent`. */
export function createNoopLogger(): Logger {
  const noop = (): void => undefined
  const logger: Logger = {
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    child: () => logger,
  }
  return logger
}

function ambientFields(): LogFields {
  const ctx = currentContext()
  if (ctx === undefined) return {}
  const out: LogFields = {
    requestId: ctx.requestId,
    traceId: ctx.traceId,
    spanId: ctx.spanId,
  }
  if (ctx.tenant !== undefined) out.tenantId = ctx.tenant.id
  return out
}

function redact(fields: LogFields | undefined): LogFields {
  if (fields === undefined) return {}
  const seen = new WeakSet<object>()
  const result: LogFields = {}
  for (const [key, value] of Object.entries(fields)) {
    result[key] = SENSITIVE.test(key) ? REDACTED : redactValue(value, 6, seen)
  }
  return result
}

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "bigint") return value.toString()
  if (value === null || typeof value !== "object") return value
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString()
  }
  if (seen.has(value)) return "[Circular]"
  if (value instanceof Error) {
    seen.add(value)
    const out: Record<string, unknown> = {
      name: value.name,
      message: value.message,
    }
    if (value.stack !== undefined) out.stack = value.stack
    if (value.cause !== undefined && depth > 0) {
      out.cause = redactValue(value.cause, depth - 1, seen)
    }
    seen.delete(value)
    return out
  }
  if (depth <= 0) return "[MaxDepth]"

  seen.add(value)
  if (Array.isArray(value)) {
    const out = value.map((entry) => redactValue(entry, depth - 1, seen))
    seen.delete(value)
    return out
  }

  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    out[key] = SENSITIVE.test(key) ? REDACTED : redactValue(entry, depth - 1, seen)
  }
  seen.delete(value)
  return out
}

function format(record: LogFields & { level: LogLevel; message: string }): string {
  const { level, time, message, ...rest } = record as LogFields & {
    level: LogLevel
    time: string
    message: string
  }
  const extra = Object.keys(rest).length === 0 ? "" : ` ${JSON.stringify(rest)}`
  return `${String(time).slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${message}${extra}`
}
