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

const EMPTY_BUFFER = Buffer.alloc(0)
const utf8Decoder = new TextDecoder("utf-8", { fatal: true })

/**
 * Checks whether a WebSocket close status code is valid on the wire (RFC 6455 §7.4).
 * Codes 1004, 1005, 1006, 1015 are reserved and must not be sent in a Close frame.
 */
export function isValidCloseCode(code: number): boolean {
  return (
    (code >= 1000 && code <= 1003) ||
    (code >= 1007 && code <= 1014) ||
    (code >= 3000 && code <= 4999)
  )
}

export function encodeClose(code: number, reason = ""): Buffer {
  if (!isValidCloseCode(code)) {
    throw new RangeError(`Invalid WebSocket close code ${code}.`)
  }
  let reasonBytes = Buffer.from(reason, "utf8")
  if (reasonBytes.byteLength > 123) {
    reasonBytes = reasonBytes.subarray(0, 123)
  }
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
  #buffer: Buffer = EMPTY_BUFFER
  #fragments: Buffer[] = []
  #fragmentBytes = 0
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
    const rsv = first & 0x70
    const opcode = (first & 0x0f) as Opcode
    const masked = (second & 0x80) !== 0
    let length = second & 0x7f
    let offset = 2

    if (rsv !== 0) {
      return { failure: { code: 1002, reason: "Non-zero RSV bits without negotiated extension." } }
    }

    if (!masked) {
      return { failure: { code: 1002, reason: "Client frames must be masked." } }
    }

    const isControl = (opcode & 0x08) !== 0
    if (isControl) {
      if (!fin) {
        return { failure: { code: 1002, reason: "Control frames must not be fragmented." } }
      }
      if (length > 125) {
        return { failure: { code: 1002, reason: "Control frame payload exceeds 125 bytes." } }
      }
    }

    if (length === 126) {
      if (buffer.byteLength < offset + 2) return undefined
      length = buffer.readUInt16BE(offset)
      offset += 2
    } else if (length === 127) {
      if (buffer.byteLength < offset + 8) return undefined
      if (((buffer[offset] as number) & 0x80) !== 0) {
        return { failure: { code: 1002, reason: "64-bit payload length must have MSB 0." } }
      }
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

    const remaining = buffer.subarray(offset + length)
    if (remaining.byteLength === 0) {
      this.#buffer = EMPTY_BUFFER
    } else if (
      remaining.buffer.byteLength > remaining.byteLength * 4 &&
      remaining.buffer.byteLength > 4096
    ) {
      this.#buffer = Buffer.from(remaining)
    } else {
      this.#buffer = remaining
    }

    // Control frames: never fragmented, may interleave with a fragmented message.
    if (opcode === OPCODE.CLOSE) {
      if (payload.byteLength === 1) {
        return { failure: { code: 1002, reason: "Close frame payload cannot be 1 byte." } }
      }
      if (payload.byteLength >= 2) {
        const code = payload.readUInt16BE(0)
        if (!isValidCloseCode(code)) {
          return { failure: { code: 1002, reason: `Invalid close code ${code}.` } }
        }
        if (payload.byteLength > 2 && !isValidUtf8(payload.subarray(2))) {
          return { failure: { code: 1007, reason: "Invalid UTF-8 in close reason." } }
        }
      }
      return { message: { kind: "close", payload } }
    }
    if (opcode === OPCODE.PING) return { message: { kind: "ping", payload } }
    if (opcode === OPCODE.PONG) return { message: { kind: "pong", payload } }

    if (opcode === OPCODE.CONTINUATION) {
      if (this.#fragmentOpcode === undefined) {
        return { failure: { code: 1002, reason: "Continuation frame with nothing to continue." } }
      }
      if (this.#fragmentBytes + payload.byteLength > this.#maxMessageBytes) {
        this.#fragments = []
        this.#fragmentBytes = 0
        this.#fragmentOpcode = undefined
        return { failure: { code: 1009, reason: "Message too large." } }
      }
      this.#fragments.push(payload)
      this.#fragmentBytes += payload.byteLength
      if (!fin) return {}
      const whole = Buffer.concat(this.#fragments)
      const kind = this.#fragmentOpcode === OPCODE.TEXT ? ("text" as const) : ("binary" as const)
      this.#fragments = []
      this.#fragmentBytes = 0
      this.#fragmentOpcode = undefined
      if (kind === "text" && !isValidUtf8(whole)) {
        return { failure: { code: 1007, reason: "Invalid UTF-8 in text message." } }
      }
      return { message: { kind, payload: whole } }
    }

    if (opcode !== OPCODE.TEXT && opcode !== OPCODE.BINARY) {
      return {
        failure: { code: 1002, reason: `Unknown opcode 0x${(opcode as number).toString(16)}.` },
      }
    }

    if (this.#fragmentOpcode !== undefined) {
      return { failure: { code: 1002, reason: "New data frame inside a fragmented message." } }
    }

    if (!fin) {
      this.#fragmentOpcode = opcode
      this.#fragments = [payload]
      this.#fragmentBytes = payload.byteLength
      return {}
    }

    if (opcode === OPCODE.TEXT && !isValidUtf8(payload)) {
      return { failure: { code: 1007, reason: "Invalid UTF-8 in text frame." } }
    }

    return { message: { kind: opcode === OPCODE.TEXT ? "text" : "binary", payload } }
  }
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    utf8Decoder.decode(bytes)
    return true
  } catch {
    return false
  }
}
