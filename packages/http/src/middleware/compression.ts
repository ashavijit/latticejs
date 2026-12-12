import { promisify } from "node:util"
import {
  brotliCompress,
  brotliCompressSync,
  constants,
  deflate,
  deflateSync,
  gzip,
  gzipSync,
} from "node:zlib"
import { COMPRESSION_POLICY } from "../internal/keys.js"
import { type NamedStage, named } from "../pipeline/stage.js"

const brotliCompressAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)
const deflateAsync = promisify(deflate)

export type Encoding = "br" | "gzip" | "deflate"

export interface CompressionOptions {
  /** Minimum body size in bytes before compressing. Below this, compression costs more than it saves. */
  threshold?: number
  /** Encodings to offer, in preference order. */
  encodings?: readonly Encoding[]
  /** Compression level, 0-9 for gzip/deflate and 0-11 for brotli. */
  level?: number
  /** Content types worth compressing. Matched against the type before any parameters. */
  contentTypes?: readonly (string | RegExp)[]
}

/** What the transport needs in order to compress a serialized body. */
export interface CompressionPolicy {
  readonly threshold: number
  readonly encodings: readonly Encoding[]
  readonly level: number | undefined
  matches(contentType: string): boolean
}

const DEFAULT_TYPES: readonly (string | RegExp)[] = [
  "application/json",
  "application/javascript",
  "application/xml",
  "image/svg+xml",
  /^text\//,
  /\+json$/,
  /\+xml$/,
]

/**
 * Compresses responses that are worth compressing.
 *
 * Applies to values a handler returns. A handler that writes the response itself with
 * `ctx.response.send()` is left alone, because it may already be streaming something the
 * framework must not buffer.
 *
 * `Vary: Accept-Encoding` is always set when a body is compressed, so a shared cache cannot
 * hand a gzipped body to a client that did not ask for one.
 */
export function compression(options: CompressionOptions = {}): NamedStage {
  const types = options.contentTypes ?? DEFAULT_TYPES

  const policy: CompressionPolicy = {
    threshold: options.threshold ?? 1024,
    encodings: options.encodings ?? ["br", "gzip", "deflate"],
    level: options.level,
    matches(contentType: string): boolean {
      const media = contentType.split(";")[0]?.trim().toLowerCase() ?? ""
      return types.some((entry) => {
        if (typeof entry === "string") return entry === media
        entry.lastIndex = 0
        return entry.test(media)
      })
    },
  }

  return named("compression", async (context, next) => {
    context.state.set(COMPRESSION_POLICY, policy)
    return next()
  })
}

/**
 * Picks the best mutually-supported encoding.
 *
 * Honours quality values, and treats `identity;q=0` as the client refusing uncompressed
 * bodies rather than as a preference.
 */
export function negotiateEncoding(
  acceptEncoding: string | undefined,
  offered: readonly Encoding[],
): Encoding | undefined {
  if (acceptEncoding === undefined || acceptEncoding.length === 0) return undefined

  const weights = new Map<string, number>()

  for (const part of acceptEncoding.split(",")) {
    const [nameRaw, ...params] = part.split(";")
    const name = nameRaw?.trim().toLowerCase()
    if (name === undefined || name === "") continue

    const quality = params
      .map((param) => param.trim())
      .find((param) => param.toLowerCase().startsWith("q="))
      ?.slice(2)

    const parsed = quality === undefined ? 1 : Number(quality)
    weights.set(name, Number.isFinite(parsed) && parsed >= 0 ? parsed : 0)
  }

  const wildcard = weights.get("*")
  let best: Encoding | undefined
  let bestWeight = 0

  for (const encoding of offered) {
    const weight = weights.get(encoding) ?? wildcard ?? 0
    if (weight > bestWeight) {
      best = encoding
      bestWeight = weight
    }
  }

  return bestWeight > 0 ? best : undefined
}

/** Compresses a buffer asynchronously on the libuv threadpool. */
export async function compressAsync(
  body: Uint8Array,
  encoding: Encoding,
  level?: number,
): Promise<Uint8Array> {
  if (encoding === "br") {
    return brotliCompressAsync(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: level ?? 5,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
      },
    })
  }

  const options = level === undefined ? {} : { level }
  return encoding === "gzip" ? gzipAsync(body, options) : deflateAsync(body, options)
}

/** Compresses a buffer synchronously with the chosen encoding. */
export function compress(body: Uint8Array, encoding: Encoding, level?: number): Uint8Array {
  if (encoding === "br") {
    return brotliCompressSync(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: level ?? 5,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
      },
    })
  }

  const options = level === undefined ? {} : { level }
  return encoding === "gzip" ? gzipSync(body, options) : deflateSync(body, options)
}
