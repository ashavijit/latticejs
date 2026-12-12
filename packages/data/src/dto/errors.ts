import { AppError } from "@latticejs/core"
import type { Issue } from "./types.js"

/**
 * A value failed its contract.
 *
 * Carries every issue rather than the first, so a client gets one round trip per fix rather
 * than one per field. Maps to HTTP 422.
 */
export class ValidationError extends AppError {
  override code = "VALIDATION_FAILED"
  override status = 422
  readonly issues: readonly Issue[]

  constructor(issues: readonly Issue[], message = "Validation failed") {
    super(message, { details: { issues: issues.map(toDetail) } })
    this.issues = issues
  }

  /** Groups issues by path, in the shape a form renderer wants. */
  byPath(): Readonly<Record<string, readonly string[]>> {
    const grouped: Record<string, string[]> = Object.create(null) as Record<string, string[]>
    for (const issue of this.issues) {
      const key = issue.path === "" ? "$" : issue.path
      const messages = grouped[key] ?? []
      messages.push(issue.message)
      grouped[key] = messages
    }
    return grouped
  }
}

function toDetail(issue: Issue): Record<string, unknown> {
  return {
    path: issue.path,
    code: issue.code,
    message: issue.message,
    ...(issue.expected === undefined ? {} : { expected: issue.expected }),
    ...(issue.received === undefined ? {} : { received: issue.received }),
  }
}
