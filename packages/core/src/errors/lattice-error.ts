import { AppError, type ErrorDetails } from "./app-error.js"
import type { LatticeErrorCode } from "./error-codes.js"

export interface LatticeErrorOptions {
  /** What the developer should do about it. Required — an error without a fix is a bug. */
  fix: string
  /** Where the problem lives: a module name, a file path, a provider id. */
  location?: string
  /** Dependency or import chain that led to the failure, rendered as an arrow list. */
  trace?: readonly string[]
  details?: ErrorDetails
  cause?: unknown
}

/**
 * A failure in the framework itself or in how an application is wired.
 *
 * `LatticeError` is never returned to an HTTP client. It is thrown during bootstrap or
 * graph validation and is rendered to the terminal by {@link LatticeError.format}, which
 * always states the location and the fix.
 */
export class LatticeError extends AppError {
  override readonly expose = false
  readonly fix: string
  readonly location: string | undefined
  readonly trace: readonly string[] | undefined

  constructor(code: LatticeErrorCode, message: string, options: LatticeErrorOptions) {
    super(message, {
      code,
      status: 500,
      ...(options.details === undefined ? {} : { details: options.details }),
      ...(options.cause === undefined ? {} : { cause: options.cause }),
    })
    this.fix = options.fix
    this.location = options.location
    this.trace = options.trace
  }

  /** Renders a multi-line, terminal-friendly explanation of the failure. */
  format(): string {
    const lines = [`${this.code}`, "", this.message]

    if (this.location !== undefined) {
      lines.push("", `  at ${this.location}`)
    }

    if (this.trace !== undefined && this.trace.length > 0) {
      lines.push("")
      this.trace.forEach((entry, index) => {
        lines.push(index === 0 ? `  ${entry}` : `   -> ${entry}`)
      })
    }

    lines.push("", `Fix: ${this.fix}`)
    return lines.join("\n")
  }
}
