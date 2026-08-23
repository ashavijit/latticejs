/**
 * RESP2 wire protocol — the encoder and an incremental decoder.
 *
 * Hand-rolled rather than depending on a client library: the adapter needs eleven commands,
 * and the protocol is small enough that owning it keeps the package at zero dependencies —
 * the same bar the rest of the framework holds itself to.
 */

/** A decoded RESP value. Errors are surfaced as `RespError` instances, not thrown here. */
export type RespValue = string | number | Buffer | RespError | RespValue[] | null

/** A Redis `-ERR ...` reply, carried as a value so pipelined replies stay ordered. */
export class RespError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RespError"
  }
}

const CRLF = "\r\n"

/**
 * Encodes one command as a RESP array of bulk strings.
 *
 * Everything is sent as bulk strings — Redis coerces — which sidesteps any escaping
 * questions: binary-safe by construction.
 */
export function encodeCommand(parts: readonly (string | number | Buffer)[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${parts.length}${CRLF}`)]

  for (const part of parts) {
    const raw = Buffer.isBuffer(part) ? part : Buffer.from(String(part))
    chunks.push(Buffer.from(`$${raw.byteLength}${CRLF}`), raw, Buffer.from(CRLF))
  }

  return Buffer.concat(chunks)
}

/**
 * An incremental RESP2 decoder.
 *
 * Fed raw socket chunks; yields complete replies and retains partial frames — a bulk string
 * split across TCP packets is the normal case, not an edge case.
 */
export class RespDecoder {
  #buffer: Buffer = Buffer.alloc(0)

  /** Appends a chunk and returns every reply completed by it. */
  push(chunk: Buffer): RespValue[] {
    this.#buffer = this.#buffer.byteLength === 0 ? chunk : Buffer.concat([this.#buffer, chunk])

    const replies: RespValue[] = []
    for (;;) {
      const parsed = this.#parse(0)
      if (parsed === undefined) return replies
      replies.push(parsed.value)
      this.#buffer = this.#buffer.subarray(parsed.end)
    }
  }

  /** Bytes currently held for an incomplete frame. */
  get pending(): number {
    return this.#buffer.byteLength
  }

  #parse(offset: number): { value: RespValue; end: number } | undefined {
    if (offset >= this.#buffer.byteLength) return undefined

    const type = this.#buffer[offset]
    const lineEnd = this.#buffer.indexOf("\r\n", offset + 1)
    if (lineEnd === -1) return undefined

    const line = this.#buffer.toString("utf8", offset + 1, lineEnd)
    const afterLine = lineEnd + 2

    switch (type) {
      case 0x2b: // + simple string
        return { value: line, end: afterLine }

      case 0x2d: // - error
        return { value: new RespError(line), end: afterLine }

      case 0x3a: // : integer
        return { value: Number(line), end: afterLine }

      case 0x24: {
        // $ bulk string
        const length = Number(line)
        if (length === -1) return { value: null, end: afterLine }
        const end = afterLine + length + 2
        if (end > this.#buffer.byteLength) return undefined
        return { value: this.#buffer.subarray(afterLine, afterLine + length), end }
      }

      case 0x2a: {
        // * array
        const count = Number(line)
        if (count === -1) return { value: null, end: afterLine }

        const items: RespValue[] = []
        let cursor = afterLine
        for (let index = 0; index < count; index += 1) {
          const item = this.#parse(cursor)
          if (item === undefined) return undefined
          items.push(item.value)
          cursor = item.end
        }
        return { value: items, end: cursor }
      }

      default:
        throw new RespError(`Unexpected RESP type byte 0x${type?.toString(16) ?? "?"}`)
    }
  }
}

/** Coerces a reply to a UTF-8 string, or `null`. */
export function asString(value: RespValue): string | null {
  if (value === null) return null
  if (Buffer.isBuffer(value)) return value.toString("utf8")
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  return null
}

/** Coerces a reply to a number, defaulting when absent. */
export function asNumber(value: RespValue, fallback = 0): number {
  if (typeof value === "number") return value
  const text = asString(value)
  const parsed = text === null ? Number.NaN : Number(text)
  return Number.isFinite(parsed) ? parsed : fallback
}
