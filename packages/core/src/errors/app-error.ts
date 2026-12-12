/** Structured, serializable detail attached to an {@link AppError}. */
export type ErrorDetails = Record<string, unknown>

/** Wire representation of an error, as returned to HTTP clients and event consumers. */
export interface SerializedError {
  error: {
    code: string
    message: string
    requestId?: string
    details?: ErrorDetails
  }
}

export interface AppErrorOptions {
  /** Machine-readable, SCREAMING_SNAKE_CASE code. Overrides the subclass field when given. */
  code?: string
  /** HTTP status this error maps to. Overrides the subclass field when given. */
  status?: number
  /** Structured context safe to return to the caller. */
  details?: ErrorDetails
  /** Underlying error, preserved for logs but never serialized to the client. */
  cause?: unknown
}

/**
 * Base class for every error that is safe to surface to a caller.
 *
 * Subclasses declare a stable `code` and `status`; the framework maps them to the wire
 * format automatically. Anything thrown that is *not* an `AppError` is treated as an
 * unexpected failure and reported as a generic 500 with no detail leaked.
 *
 * @example
 * ```ts
 * class UserNotFound extends AppError {
 *   code = "USER_NOT_FOUND"
 *   status = 404
 * }
 *
 * throw new UserNotFound("User not found", { details: { userId } })
 * ```
 */
const APP_ERROR_BRAND = Symbol.for("lattice.app-error")

export class AppError extends Error {
  readonly [APP_ERROR_BRAND] = true
  code = "APP_ERROR"
  status = 500
  readonly details: ErrorDetails | undefined
  readonly expose: boolean = true

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = new.target.name
    if (options.code !== undefined) this.code = options.code
    if (options.status !== undefined) this.status = options.status
    this.details = options.details
    Error.captureStackTrace?.(this, new.target)
  }

  /**
   * Renders the error in the framework's wire format.
   *
   * @param requestId - Correlation id to embed, when one is available.
   */
  toJSON(requestId?: string): SerializedError {
    const id = typeof requestId === "string" && requestId !== "" ? requestId : undefined
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(id === undefined ? {} : { requestId: id }),
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    }
  }

  /** Type guard usable across package and realm boundaries. */
  static is(value: unknown): value is AppError {
    return (
      value instanceof AppError ||
      (typeof value === "object" &&
        value !== null &&
        (value as Record<symbol, unknown>)[APP_ERROR_BRAND] === true)
    )
  }
}
