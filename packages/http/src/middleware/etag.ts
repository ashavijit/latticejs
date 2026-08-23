import { createHash } from "node:crypto"
import { ETAG_POLICY } from "../internal/keys.js"
import { type NamedStage, named } from "../pipeline/stage.js"

export interface EtagOptions {
  /**
   * `"weak"` hashes length and content but marks the tag `W/`, which is right for responses
   * that are semantically but not byte-for-byte equivalent. `"strong"` is byte-exact.
   */
  strength?: "weak" | "strong"
  /** Skip bodies larger than this, in bytes, to bound hashing cost. */
  maxBytes?: number
}

/** What the transport needs in order to tag a serialized body. */
export interface EtagPolicy {
  readonly weak: boolean
  readonly maxBytes: number
}

/**
 * Adds `ETag` to responses and answers `If-None-Match` with 304.
 *
 * Runs on the serialized body, after compression has been decided but before the bytes are
 * written, so the tag identifies the resource rather than a particular encoding of it.
 */
export function etag(options: EtagOptions = {}): NamedStage {
  const policy: EtagPolicy = {
    weak: (options.strength ?? "weak") === "weak",
    maxBytes: options.maxBytes ?? 5 * 1024 * 1024,
  }

  return named("etag", async (context, next) => {
    context.state.set(ETAG_POLICY, policy)
    return next()
  })
}

/** Computes an entity tag for a body. */
export function computeEtag(body: Uint8Array, weak: boolean): string {
  const digest = createHash("sha1").update(body).digest("base64url")
  const tag = `"${body.byteLength.toString(16)}-${digest.slice(0, 27)}"`
  return weak ? `W/${tag}` : tag
}

/**
 * Reports whether an `If-None-Match` header matches a tag.
 *
 * Comparison is weak per RFC 9110: `W/"x"` and `"x"` match, which is what makes a
 * conditional GET work against a compressed response.
 */
export function matchesEtag(ifNoneMatch: string | undefined, tag: string): boolean {
  if (ifNoneMatch === undefined || ifNoneMatch.length === 0) return false
  if (ifNoneMatch.trim() === "*") return true

  const normalized = stripWeak(tag)
  return ifNoneMatch
    .split(",")
    .map((candidate) => stripWeak(candidate.trim()))
    .some((candidate) => candidate === normalized)
}

function stripWeak(tag: string): string {
  return tag.startsWith("W/") ? tag.slice(2) : tag
}
