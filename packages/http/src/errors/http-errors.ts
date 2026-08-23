import { AppError, type ErrorDetails, type SerializedError } from "@latticejs/core"

interface HttpErrorInit {
  details?: ErrorDetails
  cause?: unknown
}

/** 400 — the request itself is malformed. */
export class BadRequest extends AppError {
  override code = "BAD_REQUEST"
  override status = 400
  constructor(message = "Bad request", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 401 — no credentials, or credentials the server could not verify. */
export class Unauthorized extends AppError {
  override code = "UNAUTHORIZED"
  override status = 401
  constructor(message = "Unauthorized", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 403 — credentials understood, permission denied. */
export class Forbidden extends AppError {
  override code = "FORBIDDEN"
  override status = 403
  constructor(message = "Forbidden", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 404 — no route, or no resource behind one. */
export class NotFound extends AppError {
  override code = "NOT_FOUND"
  override status = 404
  constructor(message = "Not found", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 405 — the path exists under other methods. */
export class MethodNotAllowed extends AppError {
  override code = "METHOD_NOT_ALLOWED"
  override status = 405
  readonly allowed: readonly string[]
  constructor(allowed: readonly string[], message = "Method not allowed") {
    super(message, { details: { allowed } })
    this.allowed = allowed
  }
}

/** 409 — the request conflicts with current state. */
export class Conflict extends AppError {
  override code = "CONFLICT"
  override status = 409
  constructor(message = "Conflict", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 413 — the body exceeds the configured limit. */
export class PayloadTooLarge extends AppError {
  override code = "PAYLOAD_TOO_LARGE"
  override status = 413
  constructor(message = "Payload too large", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 415 — the body's media type is not one this route accepts. */
export class UnsupportedMediaType extends AppError {
  override code = "UNSUPPORTED_MEDIA_TYPE"
  override status = 415
  constructor(message = "Unsupported media type", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 429 — the caller exceeded a rate limit. */
export class TooManyRequests extends AppError {
  override code = "TOO_MANY_REQUESTS"
  override status = 429
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds: number, message = "Too many requests") {
    super(message, { details: { retryAfterSeconds } })
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** 408 — the request exceeded its deadline. */
export class RequestTimeout extends AppError {
  override code = "REQUEST_TIMEOUT"
  override status = 408
  constructor(message = "Request timeout", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

/** 503 — the application is not ready or is shutting down. */
export class ServiceUnavailable extends AppError {
  override code = "SERVICE_UNAVAILABLE"
  override status = 503
  constructor(message = "Service unavailable", init: HttpErrorInit = {}) {
    super(message, init)
  }
}

export interface ErrorResponse {
  readonly status: number
  readonly body: SerializedError
  readonly headers: Readonly<Record<string, string>>
  /** Whether this should be logged as an unexpected failure rather than a handled one. */
  readonly unexpected: boolean
}

/**
 * Maps anything thrown by a handler onto a wire response.
 *
 * Only `AppError` subclasses reach the client with their message intact. Everything else is
 * an unexpected failure and becomes a bare 500, because an arbitrary `Error` message may
 * contain a connection string, a file path, or a row of someone else's data.
 */
export function toErrorResponse(error: unknown, requestId: string): ErrorResponse {
  if (error instanceof MethodNotAllowed) {
    return {
      status: error.status,
      body: error.toJSON(requestId),
      headers: { allow: error.allowed.join(", ") },
      unexpected: false,
    }
  }

  if (error instanceof TooManyRequests) {
    return {
      status: error.status,
      body: error.toJSON(requestId),
      headers: { "retry-after": String(error.retryAfterSeconds) },
      unexpected: false,
    }
  }

  if (error instanceof AppError && error.expose) {
    return {
      status: error.status,
      body: error.toJSON(requestId),
      headers: {},
      unexpected: error.status >= 500,
    }
  }

  return {
    status: 500,
    body: { error: { code: "INTERNAL_ERROR", message: "Internal server error", requestId } },
    headers: {},
    unexpected: true,
  }
}
