import { createHash } from "node:crypto"

/** RFC 6455 §1.3 — the handshake GUID, fixed by the protocol. */
const HANDSHAKE_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

export const OPCODE = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
} as const

export type Opcode = (typeof OPCODE)[keyof typeof OPCODE]

/** Computes the `Sec-WebSocket-Accept` value for a handshake key. */
export function acceptKey(secWebSocketKey: string): string {
  return createHash("sha1")
    .update(secWebSocketKey + HANDSHAKE_GUID)
    .digest("base64")
}

/**
 * Encodes one server→client frame. Servers never mask (RFC 6455 §5.1).
 */
export function encodeFrame(opcode: Opcode, payload: Uint8Array): Buffer {
  const length = payload.byteLength

  let header: Buffer
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length])
  } else if (length < 65_536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }

  return Buffer.concat([header, payload])
}

export function encodeClose(code: number, reason = ""): Buffer {
  const reasonBytes = Buffer.from(reason, "utf8")
  const payload = Buffer.alloc(2 + reasonBytes.byteLength)
  payload.writeUInt16BE(code, 0)
  reasonBytes.copy(payload, 2)
  return encodeFrame(OPCODE.CLOSE, payload)
}

export interface ParsedMessage {
  readonly kind: "text" | "binary" | "close" | "ping" | "pong"
  readonly payload: Buffer
}

export interface ParserFailure {
  readonly code: number
  readonly reason: string
}

/**
 * An incremental parser for client→server frames.
 *
 * Feeds on raw socket chunks and yields complete messages: fragmented data frames are
 * reassembled, control frames pass through immediately (they may interleave with
 * fragments, RFC 6455 §5.4). Protocol violations — an unmasked client frame, a bad
 * opcode, an oversized message — surface as a {@link ParserFailure} with the close code
 * the server must answer with.
 */
export class FrameParser {
  #buffer: Buffer = Buffer.alloc(0)
  #fragments: Buffer[] = []
  #fragmentOpcode: Opcode | undefined
  readonly #maxMessageBytes: number

  constructor(maxMessageBytes = 1_048_576) {
    this.#maxMessageBytes = maxMessageBytes
  }

  /** Consumes a chunk; returns completed messages, or a failure the caller must close on. */
  feed(chunk: Buffer): { messages: ParsedMessage[] } | { failure: ParserFailure } {
    this.#buffer = this.#buffer.byteLength === 0 ? chunk : Buffer.concat([this.#buffer, chunk])
    const messages: ParsedMessage[] = []

    for (;;) {
      const result = this.#next()
      if (result === undefined) return { messages }
      if ("failure" in result) return result
      if (result.message !== undefined) messages.push(result.message)
    }
  }

  #next(): { message?: ParsedMessage } | { failure: ParserFailure } | undefined {
    const buffer = this.#buffer
    if (buffer.byteLength < 2) return undefined

    const first = buffer[0] as number
    const second = buffer[1] as number
    const fin = (first & 0x80) !== 0
    const opcode = (first & 0x0f) as Opcode
    const masked = (second & 0x80) !== 0
    let length = second & 0x7f
    let offset = 2

    if (!masked) {
      return { failure: { code: 1002, reason: "Client frames must be masked." } }
    }

    if (length === 126) {
      if (buffer.byteLength < offset + 2) return undefined
      length = buffer.readUInt16BE(offset)
      offset += 2
    } else if (length === 127) {
      if (buffer.byteLength < offset + 8) return undefined
      const big = buffer.readBigUInt64BE(offset)
      if (big > BigInt(this.#maxMessageBytes)) {
        return { failure: { code: 1009, reason: "Message too large." } }
      }
      length = Number(big)
      offset += 8
    }

    if (length > this.#maxMessageBytes) {
      return { failure: { code: 1009, reason: "Message too large." } }
    }

    if (buffer.byteLength < offset + 4 + length) return undefined
    const mask = buffer.subarray(offset, offset + 4)
    offset += 4

    const payload = Buffer.allocUnsafe(length)
    for (let index = 0; index < length; index += 1) {
      payload[index] = (buffer[offset + index] as number) ^ (mask[index % 4] as number)
    }
    this.#buffer = buffer.subarray(offset + length)

    // Control frames: never fragmented, may interleave with a fragmented message.
    if (opcode === OPCODE.CLOSE) return { message: { kind: "close", payload } }
    if (opcode === OPCODE.PING) return { message: { kind: "ping", payload } }
    if (opcode === OPCODE.PONG) return { message: { kind: "pong", payload } }

    if (opcode === OPCODE.CONTINUATION) {
      if (this.#fragmentOpcode === undefined) {
        return { failure: { code: 1002, reason: "Continuation frame with nothing to continue." } }
      }
      this.#fragments.push(payload)
      if (!fin) return {}
      const whole = Buffer.concat(this.#fragments)
      const kind = this.#fragmentOpcode === OPCODE.TEXT ? ("text" as const) : ("binary" as const)
      this.#fragments = []
      this.#fragmentOpcode = undefined
      if (whole.byteLength > this.#maxMessageBytes) {
        return { failure: { code: 1009, reason: "Message too large." } }
      }
      return { message: { kind, payload: whole } }
    }

    if (opcode !== OPCODE.TEXT && opcode !== OPCODE.BINARY) {
      return {
        failure: { code: 1002, reason: `Unknown opcode 0x${(opcode as number).toString(16)}.` },
      }
    }

    if (!fin) {
      if (this.#fragmentOpcode !== undefined) {
        return { failure: { code: 1002, reason: "New data frame inside a fragmented message." } }
      }
      this.#fragmentOpcode = opcode
      this.#fragments = [payload]
      return {}
    }

    return { message: { kind: opcode === OPCODE.TEXT ? "text" : "binary", payload } }
  }
}
