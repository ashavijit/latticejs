import { createHmac, timingSafeEqual } from "node:crypto"
import { parseCookies } from "../http/response.js"
import { type NamedStage, named } from "../pipeline/stage.js"

/**
 * Configures the `cookies()` stage.
 *
 * Distinct from {@link CookieAttributes}, which describes what goes onto an outgoing cookie.
 */
export interface CookieParserOptions {
  /**
   * Keys used to sign and verify cookies.
   *
   * The first key signs; every key verifies, so a secret can be rotated by prepending the new
   * one and keeping the old until existing cookies expire.
   */
  secrets?: readonly string[]
}

/** Parses the `Cookie` header into `ctx.request.cookies`. */
export function cookies(options: CookieParserOptions = {}): NamedStage {
  const secrets = options.secrets ?? []

  return named("cookies", async (context, next) => {
    const parsed = parseCookies(context.request.header("cookie"))
    context.request.cookies = secrets.length === 0 ? parsed : verifyAll(parsed, secrets)
    return next()
  })
}

/** Signs a value so it can be verified on the way back in. */
export function signValue(value: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(value).digest("base64url")
  return `${value}.${signature}`
}

/**
 * Verifies a signed value against any accepted secret.
 *
 * Comparison is constant-time; a fast string compare here leaks the signature one byte at a
 * time to anyone willing to measure.
 */
export function verifyValue(signed: string, secrets: readonly string[]): string | undefined {
  const separator = signed.lastIndexOf(".")
  if (separator <= 0) return undefined

  const value = signed.slice(0, separator)
  const provided = Buffer.from(signed.slice(separator + 1))

  for (const secret of secrets) {
    const expected = Buffer.from(createHmac("sha256", secret).update(value).digest("base64url"))
    if (expected.length === provided.length && timingSafeEqual(expected, provided)) return value
  }

  return undefined
}

function verifyAll(
  parsed: Readonly<Record<string, string>>,
  secrets: readonly string[],
): Readonly<Record<string, string>> {
  const verified: Record<string, string> = {}

  for (const [name, raw] of Object.entries(parsed)) {
    const value = verifyValue(raw, secrets)
    if (value !== undefined) verified[name] = value
  }

  return verified
}
