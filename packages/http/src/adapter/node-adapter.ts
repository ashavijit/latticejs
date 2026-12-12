import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { Socket } from "node:net"
import type { TransportAddress } from "@latticejs/core"
import {
  type ClientAddressOptions,
  clientAddress,
  type HttpRequest,
  parseQuery,
  type QueryValue,
} from "../http/request.js"
import {
  type CookieAttributes,
  type HttpResponse,
  type ResponseBody,
  serializeCookie,
} from "../http/response.js"
import { isBodyless, statusText } from "../http/status.js"
import { normalizePath } from "../router/path.js"
import type { AdapterOptions, Dispatch, HttpAdapter, ListenOptions } from "./adapter.js"

const EMPTY: Readonly<Record<string, never>> = Object.freeze({})

/**
 * Wraps `IncomingMessage` behind the framework's request surface.
 *
 * Only what routing needs (method, path, headers) is computed up front; the query map,
 * client address and forwarded-protocol resolution live behind cached prototype getters, so
 * a handler that never reads them never pays for them.
 */
class NodeRequest implements HttpRequest {
  readonly method: string
  readonly url: string
  readonly path: string
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly raw: IncomingMessage
  params: Readonly<Record<string, string>> = EMPTY
  body: unknown = undefined
  cookies: Readonly<Record<string, string>> = EMPTY
  #options: AdapterOptions
  #addressOptions: ClientAddressOptions
  #response: ServerResponse
  #query: Readonly<Record<string, QueryValue>> | undefined = undefined
  #protocol: string | undefined = undefined
  #host: string | undefined = undefined
  #ip: string | undefined = undefined
  #signal: AbortSignal | undefined = undefined

  constructor(
    message: IncomingMessage,
    options: AdapterOptions,
    addressOptions: ClientAddressOptions,
    response: ServerResponse,
  ) {
    this.raw = message
    this.method = message.method ?? "GET"
    this.url = message.url ?? "/"
    this.path = normalizePath(this.url)
    this.headers = normalizeHeaders(message.headers)
    this.#options = options
    this.#addressOptions = addressOptions
    this.#response = response
  }

  /** Built on first read: the controller and close listener cost real time per request. */
  get signal(): AbortSignal {
    if (this.#signal === undefined) {
      const abort = new AbortController()
      const response = this.#response
      if (response.destroyed && !response.writableEnded) {
        abort.abort(new Error("Client disconnected before the response completed."))
      } else {
        response.once("close", () => {
          if (!response.writableEnded) {
            abort.abort(new Error("Client disconnected before the response completed."))
          }
        })
      }
      this.#signal = abort.signal
    }
    return this.#signal
  }

  get query(): Readonly<Record<string, QueryValue>> {
    this.#query ??= parseQuery(this.url)
    return this.#query
  }

  set query(value: Readonly<Record<string, QueryValue>>) {
    this.#query = value
  }

  get protocol(): string {
    if (this.#protocol === undefined) {
      const forwarded =
        this.#options.trustProxy === true ? this.headers["x-forwarded-proto"] : undefined
      const proto = forwarded?.split(",")[0]?.trim().toLowerCase()
      if (proto !== undefined && proto.length > 0) {
        this.#protocol = proto
      } else {
        const encrypted = (this.raw.socket as { encrypted?: boolean }).encrypted === true
        this.#protocol = encrypted ? "https" : "http"
      }
    }
    return this.#protocol
  }

  get host(): string {
    this.#host ??= this.headers["host"] ?? "localhost"
    return this.#host
  }

  get ip(): string {
    this.#ip ??= clientAddress(
      this.headers,
      this.raw.socket.remoteAddress ?? "",
      this.#addressOptions,
    )
    return this.#ip
  }

  header(name: string): string | undefined {
    const value = this.headers[name.toLowerCase()]
    return Array.isArray(value) ? value.join(", ") : value
  }

  stream(): AsyncIterable<Uint8Array> {
    return this.raw as unknown as AsyncIterable<Uint8Array>
  }
}

class NodeResponse implements HttpResponse {
  readonly raw: ServerResponse
  readonly #method: string
  #sent = false
  #status = 200
  #statusExplicit = false
  // Headers accumulate in a plain object and reach Node in ONE writeHead call at send
  // time: per-setHeader storage and validation was measured at 3x the header cost of the
  // batched form. Names are lowercased on the way in so reads are exact-match.
  #headers: Record<string, string | number | string[]> = Object.create(null) as Record<
    string,
    string | number | string[]
  >

  constructor(response: ServerResponse, method: string) {
    this.raw = response
    this.#method = method
  }

  get statusCode(): number {
    return this.#status
  }

  /** Whether status() was explicitly called on this response. */
  get statusExplicit(): boolean {
    return this.#statusExplicit
  }

  get sent(): boolean {
    return this.#sent
  }

  status(code: number): this {
    this.#assertOpen("status")
    this.#status = code
    this.#statusExplicit = true
    return this
  }

  header(name: string, value: string | readonly string[]): this {
    this.#assertOpen("header")
    this.#headers[name.toLowerCase()] = Array.isArray(value) ? [...value] : (value as string)
    return this
  }

  appendHeader(name: string, value: string): this {
    this.#assertOpen("appendHeader")
    const key = name.toLowerCase()
    const existing = this.#headers[key]
    if (existing === undefined) {
      this.#headers[key] = value
    } else if (Array.isArray(existing)) {
      this.#headers[key] = [...existing, value]
    } else {
      this.#headers[key] = [String(existing), value]
    }
    return this
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const value = this.#headers[name.toLowerCase()]
    if (value === undefined) return undefined
    return Array.isArray(value) ? value : String(value)
  }

  removeHeader(name: string): this {
    this.#assertOpen("removeHeader")
    delete this.#headers[name.toLowerCase()]
    return this
  }

  #flush(): void {
    try {
      this.raw.writeHead(this.#status, this.#headers)
      this.#sent = true
    } catch (error) {
      if (this.raw.headersSent) {
        this.#sent = true
        this.raw.destroy()
      }
      throw error
    }
  }

  type(contentType: string): this {
    return this.header("content-type", contentType)
  }

  cookie(name: string, value: string, options: CookieAttributes = {}): this {
    return this.appendHeader("set-cookie", serializeCookie(name, value, options))
  }

  clearCookie(name: string, options: CookieAttributes = {}): this {
    return this.cookie(name, "", { ...options, maxAge: 0, expires: new Date(0) })
  }

  async redirect(location: string, status = 302): Promise<void> {
    this.status(status).header("location", location)
    await this.send(null)
  }

  async json(body: unknown): Promise<void> {
    if (this.getHeader("content-type") === undefined) {
      this.type("application/json")
    }
    await this.send(JSON.stringify(body))
  }

  send(body?: ResponseBody): Promise<void> {
    this.#assertOpen("send")
    const headers = this.#headers

    if (isBodyless(this.#status)) {
      // biome-ignore lint/performance/noDelete: removal must be real — writeHead would serialize an undefined value.
      delete headers["content-length"]
      this.#flush()
      return finish(this.raw)
    }

    if (this.#method === "HEAD") {
      // RFC 9110 §9.3.2: HEAD responses preserve or compute Content-Length without sending a body.
      if (headers["content-length"] === undefined) {
        if (typeof body === "string") {
          headers["content-type"] ??= "text/plain; charset=utf-8"
          headers["content-length"] = Buffer.byteLength(body)
        } else if (body instanceof Uint8Array) {
          headers["content-type"] ??= "application/octet-stream"
          headers["content-length"] = body.byteLength
        } else if (body !== undefined && body !== null && !isAsyncIterable(body)) {
          const serialized = JSON.stringify(body)
          headers["content-type"] ??= "application/json"
          headers["content-length"] = Buffer.byteLength(serialized)
        }
      }
      this.#flush()
      return finish(this.raw)
    }

    if (body === undefined || body === null) {
      headers["content-length"] = 0
      this.#flush()
      return finish(this.raw)
    }

    if (typeof body === "string") {
      headers["content-type"] ??= "text/plain; charset=utf-8"
      // Passed through as a string: `end(string)` lets Node emit headers and body in a
      // single write, with the UTF-8 encoding done at the socket instead of here.
      headers["content-length"] = Buffer.byteLength(body)
      this.#flush()
      return finish(this.raw, body)
    }

    if (body instanceof Uint8Array) {
      headers["content-type"] ??= "application/octet-stream"
      headers["content-length"] = body.byteLength
      this.#flush()
      return finish(this.raw, body)
    }

    if (isAsyncIterable(body)) {
      headers["content-type"] ??= "application/octet-stream"
      this.#flush()
      return this.#stream(body)
    }

    const serialized = JSON.stringify(body)
    headers["content-type"] ??= "application/json"
    headers["content-length"] = Buffer.byteLength(serialized)
    this.#flush()
    return finish(this.raw, serialized)
  }

  async #stream(body: AsyncIterable<Uint8Array>): Promise<void> {
    try {
      for await (const chunk of body) {
        if (this.raw.destroyed) return
        if (!this.raw.write(chunk)) await drain(this.raw)
      }
      if (!this.raw.destroyed && !this.raw.writableEnded) {
        await finish(this.raw)
      }
    } catch (error) {
      if (!this.raw.destroyed) this.raw.destroy()
      throw error
    }
  }

  #assertOpen(operation: string): void {
    if (!this.#sent) return
    throw new Error(
      `Cannot call ${operation}() after the response was sent (${this.#status} ${statusText(this.#status)}).`,
    )
  }
}

/**
 * The built-in adapter, over Node's `http` module.
 *
 * It is the default because it adds no dependency and no indirection. Fastify and Bun are
 * first-party adapters for deployments that want them; nothing above the adapter changes.
 */
export class NodeHttpAdapter implements HttpAdapter {
  readonly name = "node-http"
  readonly #options: AdapterOptions
  readonly #addressOptions: ClientAddressOptions
  readonly #sockets = new Set<Socket>()
  #server: Server | undefined
  #upgradeHandler: import("./adapter.js").UpgradeHandler | undefined
  #dispatch: Dispatch | undefined
  #closing = false

  constructor(options: AdapterOptions = {}) {
    this.#options = options
    this.#addressOptions = {
      ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
      ...(options.proxyDepth === undefined ? {} : { proxyDepth: options.proxyDepth }),
    }
  }

  onUpgrade(handler: import("./adapter.js").UpgradeHandler): void {
    this.#upgradeHandler = handler
    this.#server?.on("upgrade", handler)
  }

  bind(dispatch: Dispatch): void {
    this.#dispatch = dispatch
  }

  async listen(options: ListenOptions): Promise<TransportAddress> {
    const dispatch = this.#dispatch
    if (dispatch === undefined) {
      throw new Error("NodeHttpAdapter.listen() was called before bind().")
    }

    const server = createServer(
      this.#options.maxHeaderSize === undefined
        ? {}
        : { maxHeaderSize: this.#options.maxHeaderSize },
      (message, response) => {
        const handled = dispatch(
          new NodeRequest(message, this.#options, this.#addressOptions, response),
          new NodeResponse(response, message.method ?? "GET"),
        )

        // A handler that never reads the body leaves it queued on the socket, and Node will
        // not serve the next keep-alive request on that connection until it drains.
        void handled
          .catch(() => undefined)
          .finally(() => {
            if (!message.readableEnded) message.resume()
            if (this.#closing) server.closeIdleConnections?.()
          })
      },
    )

    if (this.#options.keepAliveTimeout !== undefined) {
      server.keepAliveTimeout = this.#options.keepAliveTimeout
    }
    if (this.#options.requestTimeout !== undefined) {
      server.requestTimeout = this.#options.requestTimeout
    }

    server.on("connection", (socket) => {
      this.#sockets.add(socket)
      socket.once("close", () => this.#sockets.delete(socket))
    })

    if (this.#upgradeHandler !== undefined) {
      server.on("upgrade", this.#upgradeHandler)
    }

    this.#server = server

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error)
      server.once("error", onError)
      server.listen(options.port, options.host, () => {
        server.off("error", onError)
        resolve()
      })
    })

    const address = server.address()
    const port = typeof address === "object" && address !== null ? address.port : options.port
    const host = options.host === "0.0.0.0" || options.host === "::" ? "localhost" : options.host
    const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host

    return { protocol: "http", host, port, url: `http://${formattedHost}:${port}` }
  }

  async close(gracePeriodMs = 10_000): Promise<void> {
    const server = this.#server
    if (server === undefined || this.#closing) return
    this.#closing = true

    await new Promise<void>((resolve) => {
      let settled = false
      const done = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }

      const timer = setTimeout(() => {
        for (const socket of this.#sockets) socket.destroy()
        this.#sockets.clear()
        done()
      }, gracePeriodMs)
      timer.unref?.()

      server.close(() => done())
      server.closeIdleConnections?.()
    })

    this.#server = undefined
    this.#closing = false
  }
}

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array> {
  return typeof value === "object" && value !== null && Symbol.asyncIterator in value
}

const FLUSHED = Promise.resolve()

/**
 * Ends the response without waiting for the socket flush: `end()` has already accepted the
 * whole body, Node delivers it on its own, and parking a promise until the "finish" event
 * only delays the request's teardown by a turn of the event loop. Backpressure is the
 * streaming path's concern, handled by `drain` before each chunk.
 */
function finish(response: ServerResponse, body?: Uint8Array | string): Promise<void> {
  if (body === undefined) {
    response.end()
  } else {
    response.end(body)
  }
  return FLUSHED
}

/**
 * Waits for backpressure to clear.
 *
 * Also settles on "close": a client that disconnects mid-stream never emits "drain", and
 * waiting only for it would park the handler forever.
 */
function drain(response: ServerResponse): Promise<void> {
  if (response.destroyed || response.writableEnded) return FLUSHED
  return new Promise((resolve) => {
    const settle = (): void => {
      response.off("drain", settle)
      response.off("close", settle)
      resolve()
    }
    response.once("drain", settle)
    response.once("close", settle)
  })
}

/**
 * Flattens repeated headers into the comma-joined form the rest of the framework reads.
 *
 * Node already joins most duplicates, but `set-cookie` arrives as an array — and any future
 * adapter may pass arrays for everything. Handing a `string[]` to code typed for `string`
 * turns into `.trim is not a function` deep inside a tenant resolver.
 */
function normalizeHeaders(raw: IncomingHttpHeaders): Readonly<Record<string, string | undefined>> {
  let needsCopy = false
  for (const key in raw) {
    if (Array.isArray(raw[key])) {
      needsCopy = true
      break
    }
  }

  // Node already joins duplicates of everything except set-cookie, so almost every request
  // takes this branch and the original object is reused without an allocation.
  if (!needsCopy) return raw as Readonly<Record<string, string | undefined>>

  const headers: Record<string, string | undefined> = Object.create(null) as Record<
    string,
    string | undefined
  >
  for (const key of Object.keys(raw)) {
    const value = raw[key]
    headers[key] = Array.isArray(value) ? value.join(", ") : value
  }
  return headers
}
