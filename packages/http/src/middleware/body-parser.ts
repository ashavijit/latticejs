import type { HttpContext } from "../context/http-context.js"
import { BadRequest, PayloadTooLarge, UnsupportedMediaType } from "../errors/http-errors.js"
import { BODY_METHODS } from "../http/method.js"
import { decodeFormComponent } from "../http/request.js"
import { type NamedStage, type Next, named } from "../pipeline/stage.js"

export interface BodyParserOptions {
  /** Maximum body size in bytes. Defaults to 1 MiB. */
  limit?: number
  /** Media types parsed as JSON. */
  json?: readonly string[]
  /** Media types parsed as URL-encoded form data. */
  urlencoded?: readonly string[]
  /** Media types kept as a decoded string. */
  text?: readonly string[]
  /**
   * What to do with a media type none of the lists claim.
   *
   * `"raw"` keeps the bytes, `"ignore"` leaves the body `undefined`, `"reject"` answers 415.
   */
  unknown?: "raw" | "ignore" | "reject"
}

const DEFAULT_LIMIT = 1024 * 1024

/**
 * Reads and parses the request body.
 *
 * On by default. Reads with a hard byte ceiling enforced while streaming rather than after,
 * so an oversized upload is rejected without ever being buffered.
 *
 * @throws {PayloadTooLarge} When the body exceeds `limit`.
 * @throws {BadRequest} When the declared media type does not parse.
 * @throws {UnsupportedMediaType} When `unknown` is `"reject"` and the type is unclaimed.
 */
export function bodyParser(options: BodyParserOptions = {}): NamedStage {
  const limit = options.limit ?? DEFAULT_LIMIT
  const json = new Set(options.json ?? ["application/json", "application/ld+json"])
  const urlencoded = new Set(options.urlencoded ?? ["application/x-www-form-urlencoded"])
  const text = new Set(options.text ?? ["text/plain", "text/html", "text/csv", "application/xml"])
  const unknown = options.unknown ?? "raw"

  return named("bodyParser", (context, next) => {
    const { request } = context

    // Synchronous skip for bodyless requests: no promise, no microtask, straight through.
    if (!BODY_METHODS.has(request.method)) return next()
    if (request.header("content-length") === "0") return next()
    if (
      request.header("content-length") === undefined &&
      request.header("transfer-encoding") === undefined
    ) {
      return next()
    }

    return parseBody(context, next)
  })

  async function parseBody(context: HttpContext, next: Next): Promise<unknown> {
    const { request } = context

    const declared = Number(request.header("content-length") ?? "0")
    if (Number.isFinite(declared) && declared > limit) {
      throw new PayloadTooLarge(`Body of ${declared} bytes exceeds the ${limit} byte limit.`, {
        details: { limit, received: declared },
      })
    }

    const mediaType =
      (request.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? ""
    const suffix = mediaType.endsWith("+json")

    const isClaimed =
      json.has(mediaType) || suffix || urlencoded.has(mediaType) || text.has(mediaType)

    if (!isClaimed) {
      if (unknown === "reject") {
        throw new UnsupportedMediaType(
          `Content-Type "${mediaType || "(none)"}" is not accepted here.`,
          {
            details: { received: mediaType || null },
          },
        )
      }
      if (unknown === "ignore") {
        return next()
      }
    }

    const raw = await readBody(request.stream(), limit)

    if (raw.byteLength === 0) {
      request.body = undefined
      return next()
    }

    if (json.has(mediaType) || suffix) {
      request.body = parseJson(decode(raw))
    } else if (urlencoded.has(mediaType)) {
      request.body = parseUrlencoded(decode(raw))
    } else if (text.has(mediaType)) {
      request.body = decode(raw)
    } else if (unknown === "raw") {
      request.body = raw
    }

    return next()
  }
}

async function readBody(stream: AsyncIterable<Uint8Array>, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0

  for await (const chunk of stream) {
    total += chunk.byteLength
    if (total > limit) {
      throw new PayloadTooLarge(`Body exceeded the ${limit} byte limit.`, {
        details: { limit, received: total },
      })
    }
    chunks.push(chunk)
  }

  if (chunks.length === 1) return chunks[0] as Uint8Array

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

const decoder = new TextDecoder("utf-8", { fatal: false })

function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch (error) {
    throw new BadRequest("Request body is not valid JSON.", {
      details: { reason: error instanceof Error ? error.message : "parse error" },
      cause: error,
    })
  }
}

function parseUrlencoded(body: string): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = Object.create(null) as Record<
    string,
    string | string[]
  >

  for (const pair of body.split("&")) {
    if (pair.length === 0) continue

    const equals = pair.indexOf("=")
    const key = decodeFormComponent(equals === -1 ? pair : pair.slice(0, equals))
    const value = equals === -1 ? "" : decodeFormComponent(pair.slice(equals + 1))

    if (key.length === 0 || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue
    }

    const existing = result[key]
    if (existing === undefined) {
      result[key] = value
    } else if (Array.isArray(existing)) {
      existing.push(value)
    } else {
      result[key] = [existing, value]
    }
  }

  return result
}
