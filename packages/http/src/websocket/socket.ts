import type { Duplex } from "node:stream"
import { encodeClose, encodeFrame, OPCODE } from "./frame.js"

/**
 * One connected client.
 *
 * Sending never throws on a dead connection — a client that vanished mid-broadcast is the
 * normal case, not an error — and `close` performs the protocol-correct closing handshake
 * before destroying the transport.
 */
export class WebSocketConnection {
  readonly id: string
  /** The path the client connected to. */
  readonly path: string
  /** Query parameters from the upgrade request. */
  readonly query: Readonly<Record<string, string>>
  /** Headers from the upgrade request. */
  readonly headers: Readonly<Record<string, string | undefined>>
  /** Free slot for application data — the authenticated user, typically. */
  state: Record<string, unknown> = {}
  readonly #stream: Duplex
  readonly #rooms = new Set<string>()
  readonly #hub: SocketHub
  #open = true

  constructor(options: {
    id: string
    path: string
    query: Readonly<Record<string, string>>
    headers: Readonly<Record<string, string | undefined>>
    stream: Duplex
    hub: SocketHub
  }) {
    this.id = options.id
    this.path = options.path
    this.query = options.query
    this.headers = options.headers
    this.#stream = options.stream
    this.#hub = options.hub
  }

  get open(): boolean {
    return this.#open && !this.#stream.destroyed
  }

  get rooms(): ReadonlySet<string> {
    return this.#rooms
  }

  /** Sends text, bytes, or anything else JSON-serialized. */
  send(data: string | Uint8Array | object): void {
    if (!this.open) return
    if (typeof data === "string") {
      this.#write(encodeFrame(OPCODE.TEXT, Buffer.from(data, "utf8")))
    } else if (data instanceof Uint8Array) {
      this.#write(encodeFrame(OPCODE.BINARY, data))
    } else {
      this.#write(encodeFrame(OPCODE.TEXT, Buffer.from(JSON.stringify(data), "utf8")))
    }
  }

  ping(payload: Uint8Array = Buffer.alloc(0)): void {
    if (payload.byteLength > 125) {
      throw new RangeError("WebSocket ping payload must be at most 125 bytes.")
    }
    if (this.open) this.#write(encodeFrame(OPCODE.PING, payload))
  }

  /** @internal */
  pong(payload: Uint8Array): void {
    if (this.open) this.#write(encodeFrame(OPCODE.PONG, payload))
  }

  close(code = 1000, reason = ""): void {
    if (!this.#open) return
    this.#open = false
    try {
      this.#stream.write(encodeClose(code, reason))
    } catch {
      // The socket died first; destroy below is all that is left.
    }
    // Give the close frame a moment to flush, then tear down regardless of whether the
    // client answers with its own close frame.
    const timer = setTimeout(() => this.#stream.destroy(), 500)
    timer.unref?.()
    this.#stream.once("close", () => clearTimeout(timer))
  }

  join(room: string): void {
    if (!this.open) return
    this.#rooms.add(room)
    this.#hub.attach(room, this)
  }

  leave(room: string): void {
    this.#rooms.delete(room)
    this.#hub.detach(room, this)
  }

  /** @internal */
  markClosed(): void {
    this.#open = false
    for (const room of this.#rooms) this.#hub.detach(room, this)
    this.#rooms.clear()
  }

  #write(frame: Buffer): void {
    try {
      this.#stream.write(frame)
    } catch {
      this.#open = false
    }
  }
}

/**
 * Every connection on one socket path, with room-scoped broadcast.
 *
 * @example
 * ```ts
 * socket.join(`tenant:${tenantId}`)
 * hub.to(`tenant:${tenantId}`).send({ type: "invoice.paid", invoiceId })
 * ```
 */
export class SocketHub {
  readonly #connections = new Set<WebSocketConnection>()
  readonly #rooms = new Map<string, Set<WebSocketConnection>>()

  get size(): number {
    return this.#connections.size
  }

  get connections(): ReadonlySet<WebSocketConnection> {
    return this.#connections
  }

  /** Sends to every open connection. */
  send(data: string | Uint8Array | object): void {
    for (const connection of this.#connections) connection.send(data)
  }

  /** Room-scoped sender. Unknown rooms are empty, not errors. */
  to(room: string): { send(data: string | Uint8Array | object): void } {
    const members = this.#rooms.get(room)
    return {
      send: (data) => {
        if (members === undefined) return
        for (const connection of members) connection.send(data)
      },
    }
  }

  /** @internal */
  register(connection: WebSocketConnection): void {
    this.#connections.add(connection)
  }

  /** @internal */
  unregister(connection: WebSocketConnection): void {
    this.#connections.delete(connection)
    connection.markClosed()
  }

  /** @internal */
  attach(room: string, connection: WebSocketConnection): void {
    let members = this.#rooms.get(room)
    if (members === undefined) {
      members = new Set()
      this.#rooms.set(room, members)
    }
    members.add(connection)
  }

  /** @internal */
  detach(room: string, connection: WebSocketConnection): void {
    const members = this.#rooms.get(room)
    if (members === undefined) return
    members.delete(connection)
    if (members.size === 0) this.#rooms.delete(room)
  }

  /** Closes every connection — application shutdown. */
  closeAll(code = 1001, reason = "Server shutting down"): void {
    for (const connection of this.#connections) connection.close(code, reason)
    this.#connections.clear()
    this.#rooms.clear()
  }
}
