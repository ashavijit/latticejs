import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import type { Logger } from "@latticejs/core"
import { parseQuery } from "../http/request.js"
import { normalizePath } from "../router/path.js"
import { acceptKey, FrameParser } from "./frame.js"
import { SocketHub, WebSocketConnection } from "./socket.js"

/** What connection-lifecycle handlers receive alongside the connection. */
export interface SocketContext {
  readonly hub: SocketHub
  readonly logger: Logger
}

export interface SocketDefinitionOptions {
  /** Exact path clients connect to, e.g. `/ws/chat`. */
  path: string
  /**
   * Vets the upgrade request before the handshake. Return false to refuse with HTTP 401
   * — the request never becomes a WebSocket. Throwing refuses with 500.
   */
  authorize?(request: {
    readonly path: string
    readonly query: Readonly<Record<string, string>>
    readonly headers: Readonly<Record<string, string | undefined>>
  }): boolean | Promise<boolean>
  onConnect?(socket: WebSocketConnection, context: SocketContext): unknown
  /** Text messages arrive as strings, binary as Buffers. */
  onMessage?(socket: WebSocketConnection, data: string | Buffer, context: SocketContext): unknown
  onClose?(socket: WebSocketConnection, code: number, reason: string): unknown
  /** Per-message size ceiling; larger closes the connection with 1009. Default 1 MiB. */
  maxMessageBytes?: number
  /** Allowed `Origin` values for CSWSH protection. Omit to allow any origin. */
  allowedOrigins?: readonly string[] | ((origin: string) => boolean)
}

export interface SocketDefinition extends SocketDefinitionOptions {
  readonly path: string
}

/**
 * Declares a WebSocket endpoint.
 *
 * @example
 * ```ts
 * const chat = defineSocket({
 *   path: "/ws/chat",
 *   authorize: ({ query }) => sessions.isValid(query["token"]),
 *   onConnect: (socket) => socket.join("lobby"),
 *   onMessage: (socket, data, { hub }) => hub.to("lobby").send(String(data)),
 * })
 * ```
 */
export function defineSocket(options: SocketDefinitionOptions): SocketDefinition {
  return { ...options, path: normalizePath(options.path) }
}

/**
 * Owns the upgrade path: performs the RFC 6455 handshake for known paths, then pumps
 * frames between the raw stream and the definition's handlers. One hub per path.
 */
export class SocketServer {
  readonly #definitions = new Map<string, SocketDefinition>()
  readonly #hubs = new Map<string, SocketHub>()
  readonly #logger: Logger
  #nextId = 0

  constructor(definitions: readonly SocketDefinition[], logger: Logger) {
    for (const definition of definitions) {
      if (this.#definitions.has(definition.path)) {
        throw new Error(`Two sockets declare the path "${definition.path}".`)
      }
      this.#definitions.set(definition.path, definition)
      this.#hubs.set(definition.path, new SocketHub())
    }
    this.#logger = logger
  }

  /** The hub for one declared path — the handle for server-initiated pushes. */
  hub(path: string): SocketHub {
    const hub = this.#hubs.get(normalizePath(path))
    if (hub === undefined) {
      throw new Error(`No socket is declared on "${path}".`)
    }
    return hub
  }

  get paths(): readonly string[] {
    return [...this.#definitions.keys()]
  }

  /** Wired to the HTTP server's `upgrade` event by the adapter. */
  handleUpgrade = (request: IncomingMessage, stream: Duplex, head: Buffer): void => {
    // Attach an error listener immediately so socket errors during async auth cannot crash Node.
    stream.on("error", () => stream.destroy())
    void this.#upgrade(request, stream, head).catch((error: unknown) => {
      this.#logger.error("WebSocket upgrade failed", {
        error: error instanceof Error ? error.message : String(error),
      })
      stream.destroy()
    })
  }

  async #upgrade(request: IncomingMessage, stream: Duplex, head: Buffer): Promise<void> {
    const url = request.url ?? "/"
    const path = normalizePath(url)
    const definition = this.#definitions.get(path)
    const key = request.headers["sec-websocket-key"]
    const version = request.headers["sec-websocket-version"]
    const upgradeHeader = request.headers["upgrade"]
    const connectionHeader = request.headers["connection"]

    if (definition === undefined) {
      refuse(stream, 404, "Not Found")
      return
    }
    if (
      typeof upgradeHeader !== "string" ||
      upgradeHeader.toLowerCase() !== "websocket" ||
      typeof connectionHeader !== "string" ||
      !connectionHeader
        .toLowerCase()
        .split(",")
        .some((token) => token.trim() === "upgrade")
    ) {
      refuse(stream, 400, "Bad Request")
      return
    }
    if (version !== "13") {
      refuse(stream, 426, "Upgrade Required", "Sec-WebSocket-Version: 13\r\n")
      return
    }
    if (typeof key !== "string" || !isValidWebSocketKey(key)) {
      refuse(stream, 400, "Bad Request")
      return
    }

    const headers = flattenHeaders(request.headers)

    if (definition.allowedOrigins !== undefined) {
      const origin = headers["origin"]
      const allowedOrigin =
        origin !== undefined &&
        (Array.isArray(definition.allowedOrigins)
          ? definition.allowedOrigins.includes(origin)
          : (definition.allowedOrigins as (value: string) => boolean)(origin))
      if (!allowedOrigin) {
        refuse(stream, 403, "Forbidden")
        return
      }
    }

    const query = flattenQuery(parseQuery(url))

    if (definition.authorize !== undefined) {
      const allowed = await definition.authorize({ path, query, headers })
      if (stream.destroyed) return
      if (allowed !== true) {
        refuse(stream, 401, "Unauthorized")
        return
      }
    }

    if (stream.destroyed) return

    stream.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n` +
        "\r\n",
    )

    const hub = this.#hubs.get(path) as SocketHub
    this.#nextId += 1
    const connection = new WebSocketConnection({
      id: `ws_${this.#nextId}`,
      path,
      query,
      headers,
      stream,
      hub,
    })
    hub.register(connection)

    const context: SocketContext = { hub, logger: this.#logger }
    const parser = new FrameParser(definition.maxMessageBytes)
    let closed = false
    let ready = false
    const pending: Buffer[] = head.byteLength > 0 ? [head] : []

    const finish = (code: number, reason: string): void => {
      if (closed) return
      closed = true
      hub.unregister(connection)
      try {
        void Promise.resolve(definition.onClose?.(connection, code, reason)).catch(
          (error: unknown) => this.#logSocketError("onClose", error),
        )
      } catch (error) {
        this.#logSocketError("onClose", error)
      }
    }

    const processChunk = (chunk: Buffer): void => {
      if (closed) return
      const result = parser.feed(chunk)

      if ("failure" in result) {
        connection.close(result.failure.code, result.failure.reason)
        finish(result.failure.code, result.failure.reason)
        return
      }

      for (const message of result.messages) {
        if (closed) return
        if (message.kind === "ping") {
          connection.pong(message.payload)
          continue
        }
        if (message.kind === "pong") continue
        if (message.kind === "close") {
          const code = message.payload.byteLength >= 2 ? message.payload.readUInt16BE(0) : 1005
          const reason = message.payload.subarray(2).toString("utf8")
          connection.close(code === 1005 ? 1000 : code)
          finish(code, reason)
          return
        }

        try {
          const data = message.kind === "text" ? message.payload.toString("utf8") : message.payload
          void Promise.resolve(definition.onMessage?.(connection, data, context)).catch(
            (error: unknown) => this.#logSocketError("onMessage", error),
          )
        } catch (error) {
          this.#logSocketError("onMessage", error)
        }
      }
    }

    stream.on("data", (chunk: Buffer) => {
      if (closed) return
      if (!ready) {
        pending.push(chunk)
        return
      }
      processChunk(chunk)
    })

    stream.on("close", () => finish(1006, "Connection lost"))

    try {
      await definition.onConnect?.(connection, context)
    } catch (error) {
      this.#logSocketError("onConnect", error)
      connection.close(1011, "Connection handler failed")
      finish(1011, "Connection handler failed")
      return
    }

    if (closed || !connection.open) return
    ready = true
    for (const chunk of pending.splice(0)) {
      if (closed) break
      processChunk(chunk)
    }
  }

  /** Closes every connection on every path — application shutdown. */
  closeAll(): void {
    for (const hub of this.#hubs.values()) hub.closeAll()
  }

  /**
   * Called by the framework before transports close — live connections would otherwise
   * hold the HTTP server open for its whole shutdown grace period.
   */
  beforeApplicationShutdown(): void {
    this.closeAll()
  }

  #logSocketError(hook: string, error: unknown): void {
    this.#logger.error(`WebSocket ${hook} handler failed`, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

const WS_KEY_PATTERN = /^[A-Za-z0-9+/]{22}==$/

function isValidWebSocketKey(key: string): boolean {
  if (!WS_KEY_PATTERN.test(key)) return false
  return Buffer.from(key, "base64").byteLength === 16
}

function refuse(stream: Duplex, status: number, text: string, extraHeaders = ""): void {
  try {
    stream.write(
      `HTTP/1.1 ${status} ${text}\r\n${extraHeaders}Connection: close\r\nContent-Length: 0\r\n\r\n`,
    )
  } finally {
    stream.destroy()
  }
}

function flattenHeaders(
  headers: IncomingMessage["headers"],
): Readonly<Record<string, string | undefined>> {
  const flat: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(headers)) {
    flat[name] = Array.isArray(value) ? value.join(", ") : value
  }
  return flat
}

function flattenQuery(
  query: Readonly<Record<string, string | readonly string[]>>,
): Readonly<Record<string, string>> {
  const flat: Record<string, string> = {}
  for (const [key, value] of Object.entries(query)) {
    flat[key] = Array.isArray(value) ? (value[0] as string) : (value as string)
  }
  return flat
}
