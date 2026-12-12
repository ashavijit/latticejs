import { LatticeError, LatticeErrorCode } from "@latticejs/core"

/** A parsed piece of a route pattern. */
export type PatternToken =
  | { readonly kind: "static"; readonly value: string }
  | { readonly kind: "param"; readonly name: string }
  | { readonly kind: "wildcard"; readonly name: string }

const SLASH = 47
const COLON = 58
const STAR = 42

function isNameChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code === 95
  )
}

/**
 * Normalizes a route pattern or request path to the single form the tree is built from.
 *
 * Guarantees a leading slash, collapses repeated slashes, and drops a trailing slash so
 * `/users` and `/users/` are the same route rather than two that shadow each other.
 */
export function normalizePath(path: string): string {
  // Fast path: the overwhelming majority of request targets are already canonical —
  // leading slash, no query, no doubled or trailing slash — and rebuilding those
  // character by character was the single largest cost in the router's hot path.
  if (path.charCodeAt(0) === SLASH && !path.includes("?") && !path.includes("#")) {
    if (path.length === 1) return path
    if (path.charCodeAt(path.length - 1) !== SLASH && !path.includes("//")) return path
  }

  const query = path.indexOf("?")
  const withoutQuery = query === -1 ? path : path.slice(0, query)
  const hash = withoutQuery.indexOf("#")
  const raw = hash === -1 ? withoutQuery : withoutQuery.slice(0, hash)

  if (raw.length === 0) return "/"

  let out = raw.charCodeAt(0) === SLASH ? "" : "/"
  let previousWasSlash = false

  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index)
    if (code === SLASH) {
      if (previousWasSlash) continue
      previousWasSlash = true
    } else {
      previousWasSlash = false
    }
    out += raw[index]
  }

  if (out.length > 1 && out.charCodeAt(out.length - 1) === SLASH) {
    out = out.slice(0, -1)
  }

  return out.length === 0 ? "/" : out
}

/**
 * Splits a route pattern into static runs, named parameters and a trailing wildcard.
 *
 * @throws {LatticeError} When a parameter is unnamed, a wildcard is not last, or a name is
 * used twice in the same pattern.
 */
export function parsePattern(pattern: string): readonly PatternToken[] {
  const path = normalizePath(pattern)
  const tokens: PatternToken[] = []
  const names = new Set<string>()

  let buffer = ""
  let index = 0

  const flush = (): void => {
    if (buffer.length > 0) {
      tokens.push({ kind: "static", value: buffer })
      buffer = ""
    }
  }

  const claim = (name: string): void => {
    if (names.has(name)) {
      throw new LatticeError(
        LatticeErrorCode.ROUTE_CONFLICT,
        `Route "${pattern}" uses the parameter name ":${name}" twice.`,
        { location: pattern, fix: "Give each parameter in a route a distinct name." },
      )
    }
    names.add(name)
  }

  while (index < path.length) {
    const code = path.charCodeAt(index)

    if (code === COLON) {
      if (index > 0 && path.charCodeAt(index - 1) !== SLASH) {
        throw new LatticeError(
          LatticeErrorCode.ROUTE_CONFLICT,
          `Route "${pattern}" has a parameter that does not start on a path segment boundary.`,
          {
            location: pattern,
            fix: "Place parameters as whole segments, for example `/files/:id` instead of `/files/pre:id`.",
          },
        )
      }
      flush()
      let end = index + 1
      while (end < path.length && isNameChar(path.charCodeAt(end))) end += 1
      const name = path.slice(index + 1, end)

      if (name.length === 0) {
        throw new LatticeError(
          LatticeErrorCode.ROUTE_CONFLICT,
          `Route "${pattern}" has a ":" with no parameter name.`,
          { location: pattern, fix: "Write the parameter as `:name`, for example `/users/:id`." },
        )
      }

      if (end < path.length && path.charCodeAt(end) !== SLASH) {
        throw new LatticeError(
          LatticeErrorCode.ROUTE_CONFLICT,
          `Route "${pattern}" has trailing characters after parameter ":${name}" in the same segment.`,
          {
            location: pattern,
            fix: "Parameters must occupy an entire path segment, for example `/files/:id` instead of `/files/:id.json`.",
          },
        )
      }

      claim(name)
      tokens.push({ kind: "param", name })
      index = end
      continue
    }

    if (code === STAR) {
      flush()
      const name = path.slice(index + 1)
      const wildcard = name.length === 0 ? "wildcard" : name

      if (name.includes("/")) {
        throw new LatticeError(
          LatticeErrorCode.ROUTE_CONFLICT,
          `Route "${pattern}" has path segments after its wildcard.`,
          {
            location: pattern,
            fix: "A wildcard matches the rest of the path, so it must be last.",
          },
        )
      }

      claim(wildcard)
      tokens.push({ kind: "wildcard", name: wildcard })
      return tokens
    }

    buffer += path[index]
    index += 1
  }

  flush()
  return tokens
}

/**
 * Decodes a captured parameter value.
 *
 * Malformed percent-encoding yields the raw value rather than throwing: a bad escape in a
 * URL is a client problem for the handler to reject, not a reason to 500.
 */
export function decodeParam(value: string): string {
  if (!value.includes("%")) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Length of the shared prefix of two strings. */
export function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length)
  let index = 0
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1
  return index
}
