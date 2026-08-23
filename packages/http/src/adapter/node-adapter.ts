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

class NodeRequest implements HttpRequest {
  readonly method: string
  readonly url: string
  readonly path: string
  readonly query: Readonly<Record<string, QueryValue>>
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly protocol: string
  readonly host: string
  readonly ip: string
  readonly raw: IncomingMessage
  readonly signal: AbortSignal
  params: Readonly<Record<string, string>> = EMPTY
  body: unknown = undefined
  cookies: Readonly<Record<string, string>> = EMPTY

  constructor(
    message: IncomingMessage,
    options: AdapterOptions,
    addressOptions: ClientAddressOptions,
    signal: AbortSignal,
  ) {
    this.raw = message
    this.signal = signal
    this.method = message.method ?? "GET"
    this.url = message.url ?? "/"
    this.path = normalizePath(this.url)
    this.query = parseQuery(this.url)
    this.headers = normalizeHeaders(message.headers)

    const forwardedProto =
      options.trustProxy === true ? this.headers["x-forwarded-proto"] : undefined
    this.protocol = forwardedProto?.split(",")[0]?.trim() ?? "http"
    this.host = this.headers["host"] ?? "localhost"
    this.ip = clientAddress(this.headers, message.socket.remoteAddress ?? "", addressOptions)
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

  constructor(response: ServerResponse, method: string) {
    this.raw = response
    this.#method = method
  }

  get statusCode(): number {
    return this.raw.statusCode
  }

  get sent(): boolean {
    return this.#sent
  }

  status(code: number): this {
    this.#assertOpen("status")
    this.raw.statusCode = code
    return this
  }

  header(name: string, value: string | readonly string[]): this {
    this.#assertOpen("header")
    this.raw.setHeader(name, value as string | string[])
    return this
  }

  appendHeader(name: string, value: string): this {
    this.#assertOpen("appendHeader")
    const existing = this.raw.getHeader(name)
    if (existing === undefined) {
      this.raw.setHeader(name, value)
    } else {
      this.raw.setHeader(name, [
        ...(Array.isArray(existing) ? existing : [String(existing)]),
        value,
      ])
    }
    return this
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const value = this.raw.getHeader(name)
    if (value === undefined) return undefined
    return Array.isArray(value) ? value : String(value)
  }

  removeHeader(name: string): this {
    this.#assertOpen("removeHeader")
    this.raw.removeHeader(name)
    return this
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

  async send(body?: ResponseBody): Promise<void> {
    this.#assertOpen("send")
    this.#sent = true

    if (isBodyless(this.raw.statusCode) || this.#method === "HEAD") {
      this.raw.removeHeader("content-length")
      await finish(this.raw)
      return
    }

    if (body === undefined || body === null) {
      this.raw.setHeader("content-length", 0)
      await finish(this.raw)
      return
    }

    if (typeof body === "string") {
      const buffer = Buffer.from(body, "utf8")
      if (this.getHeader("content-type") === undefined) {
        this.type("text/plain; charset=utf-8")
      }
      this.raw.setHeader("content-length", buffer.byteLength)
      await finish(this.raw, buffer)
      return
    }

    if (body instanceof Uint8Array) {
      if (this.getHeader("content-type") === undefined) {
        this.type("application/octet-stream")
      }
      this.raw.setHeader("content-length", body.byteLength)
      await finish(this.raw, body)
      return
    }

    if (isAsyncIterable(body)) {
      if (this.getHeader("content-type") === undefined) {
        this.type("application/octet-stream")
      }
      for await (const chunk of body) {
        if (this.raw.destroyed) return
        if (!this.raw.write(chunk)) await drain(this.raw)
      }
      await finish(this.raw)
      return
    }

    const serialized = Buffer.from(JSON.stringify(body), "utf8")
    if (this.getHeader("content-type") === undefined) {
      this.type("application/json")
    }
    this.raw.setHeader("content-length", serialized.byteLength)
    await finish(this.raw, serialized)
  }

  #assertOpen(operation: string): void {
    if (!this.#sent) return
    throw new Error(
      `Cannot call ${operation}() after the response was sent (${this.raw.statusCode} ${statusText(this.raw.statusCode)}).`,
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
  #dispatch: Dispatch | undefined
  #closing = false

  constructor(options: AdapterOptions = {}) {
    this.#options = options
    this.#addressOptions = {
      ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
      ...(options.proxyDepth === undefined ? {} : { proxyDepth: options.proxyDepth }),
    }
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
        const abort = new AbortController()
        response.once("close", () => {
          if (!response.writableEnded) {
            abort.abort(new Error("Client disconnected before the response completed."))
          }
        })

        const handled = dispatch(
          new NodeRequest(message, this.#options, this.#addressOptions, abort.signal),
          new NodeResponse(response, message.method ?? "GET"),
        )

        // A handler that never reads the body leaves it queued on the socket, and Node will
        // not serve the next keep-alive request on that connection until it drains.
        void handled.finally(() => {
          if (!message.readableEnded) message.resume()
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

    return { protocol: "http", host, port, url: `http://${host}:${port}` }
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

function finish(response: ServerResponse, body?: Uint8Array): Promise<void> {
  return new Promise((resolve) => {
    if (body === undefined) {
      response.end(resolve)
    } else {
      response.end(body, resolve)
    }
  })
}

/**
 * Waits for backpressure to clear.
 *
 * Also settles on "close": a client that disconnects mid-stream never emits "drain", and
 * waiting only for it would park the handler forever.
 */
function drain(response: ServerResponse): Promise<void> {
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

  const headers: Record<string, string | undefined> = {}
  for (const key of Object.keys(raw)) {
    const value = raw[key]
    headers[key] = Array.isArray(value) ? value.join(", ") : value
  }
  return headers
}
