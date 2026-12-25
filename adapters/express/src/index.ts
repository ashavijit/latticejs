import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { Socket } from "node:net"
import type { TransportAddress } from "@latticejs/core"
import type {
  AdapterOptions,
  CookieAttributes,
  Dispatch,
  HttpAdapter,
  HttpRequest,
  HttpResponse,
  ListenOptions,
  QueryValue,
  ResponseBody,
  UpgradeHandler,
} from "@latticejs/http"
import {
  clientAddress,
  isBodyless,
  normalizePath,
  parseQuery,
  serializeCookie,
} from "@latticejs/http"
import express, { type Express } from "express"

export interface ExpressAdapterOptions extends AdapterOptions {
  /** A pre-configured Express application — bring existing Express middleware or routes. */
  app?: Express
}

/**
 * Runs the Lattice pipeline on an Express `http.Server`.
 *
 * Pre-registered Express middleware executes in order; Lattice's terminal middleware dispatches
 * into the Lattice router, contracts, and pipeline without altering Express instance setup.
 */
export class ExpressHttpAdapter implements HttpAdapter {
  readonly name = "express"
  readonly #options: ExpressAdapterOptions
  readonly #app: Express
  readonly #server: Server
  readonly #sockets = new Set<Socket>()
  #dispatch: Dispatch | undefined
  #upgradeHandler: UpgradeHandler | undefined
  #mounted = false

  constructor(options: ExpressAdapterOptions = {}) {
    this.#options = options
    this.#app = options.app ?? express()
    this.#server = createServer(this.#app)
    this.#server.on("connection", (socket) => {
      this.#sockets.add(socket)
      socket.once("close", () => this.#sockets.delete(socket))
    })
  }

  /** The underlying Express application for registering ecosystem middleware before `listen()`. */
  get app(): Express {
    return this.#app
  }

  onUpgrade(handler: UpgradeHandler): void {
    if (this.#upgradeHandler !== undefined) {
      this.#server.off("upgrade", this.#upgradeHandler)
    }
    this.#upgradeHandler = handler
    this.#server.on("upgrade", handler)
  }

  bind(dispatch: Dispatch): void {
    this.#dispatch = dispatch
  }

  async listen(options: ListenOptions): Promise<TransportAddress> {
    if (this.#dispatch === undefined) {
      throw new Error("ExpressHttpAdapter.listen() was called before bind().")
    }

    if (this.#options.keepAliveTimeout !== undefined) {
      this.#server.keepAliveTimeout = this.#options.keepAliveTimeout
    }
    if (this.#options.requestTimeout !== undefined) {
      this.#server.requestTimeout = this.#options.requestTimeout
    }

    if (!this.#mounted) {
      this.#mounted = true
      this.#app.use((req, res) => {
        const dispatch = this.#dispatch
        if (dispatch === undefined) return

        const abort = new AbortController()
        res.once("close", () => {
          if (!res.writableEnded) {
            abort.abort(new Error("Client disconnected before the response completed."))
          }
        })

        void dispatch(
          new ExpressAdapterRequest(req, this.#options, abort.signal),
          new ExpressAdapterResponse(res, req.method ?? "GET"),
        )
          .catch(() => undefined)
          .finally(() => {
            if (!req.readableEnded) req.resume()
          })
      })
    }

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        this.#server.off("listening", onListening)
        reject(error)
      }
      const onListening = (): void => {
        this.#server.off("error", onError)
        resolve()
      }
      this.#server.once("error", onError)
      this.#server.once("listening", onListening)
      this.#server.listen(options.port, options.host)
    })

    const address = this.#server.address()
    const port = typeof address === "object" && address !== null ? address.port : options.port
    const host = options.host === "0.0.0.0" || options.host === "::" ? "localhost" : options.host
    const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
    const url = port === 80 ? `http://${formattedHost}` : `http://${formattedHost}:${port}`

    return {
      protocol: "http",
      host,
      port,
      url,
    }
  }

  async close(gracePeriodMs = 10_000): Promise<void> {
    if (!this.#server.listening) return
    let timer: NodeJS.Timeout | undefined
    if (gracePeriodMs >= 0) {
      timer = setTimeout(() => {
        for (const socket of this.#sockets) socket.destroy()
        this.#server.closeAllConnections?.()
      }, gracePeriodMs)
      timer.unref?.()
    }

    try {
      await new Promise<void>((resolve) => {
        this.#server.close(() => resolve())
      })
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}

const EMPTY: Readonly<Record<string, never>> = Object.freeze({})

class ExpressAdapterRequest implements HttpRequest {
  readonly method: string
  readonly url: string
  readonly path: string
  query: Readonly<Record<string, QueryValue>>
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly protocol: string
  readonly host: string
  readonly ip: string
  readonly raw: IncomingMessage
  readonly signal: AbortSignal
  params: Readonly<Record<string, string>> = EMPTY
  body: unknown = undefined
  cookies: Readonly<Record<string, string>> = EMPTY

  constructor(message: IncomingMessage, options: AdapterOptions, signal: AbortSignal) {
    this.raw = message
    this.signal = signal
    this.method = message.method ?? "GET"
    this.url = message.url ?? "/"
    this.path = normalizePath(this.url)
    this.query = parseQuery(this.url)
    this.headers = flatten(message.headers)

    const forwarded = options.trustProxy === true ? this.headers["x-forwarded-proto"] : undefined
    const encrypted = (message.socket as { encrypted?: boolean }).encrypted === true
    this.protocol = forwarded?.split(",")[0]?.trim() ?? (encrypted ? "https" : "http")
    this.host = this.headers["host"] ?? "localhost"
    this.ip = clientAddress(this.headers, message.socket.remoteAddress ?? "", {
      ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
      ...(options.proxyDepth === undefined ? {} : { proxyDepth: options.proxyDepth }),
    })
  }

  header(name: string): string | undefined {
    return this.headers[name.toLowerCase()]
  }

  stream(): AsyncIterable<Uint8Array> {
    return this.raw as unknown as AsyncIterable<Uint8Array>
  }
}

class ExpressAdapterResponse implements HttpResponse {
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
    return this.#sent || this.raw.headersSent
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
    if (existing === undefined) this.raw.setHeader(name, value)
    else {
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
    if (this.getHeader("content-type") === undefined) this.type("application/json")
    await this.send(JSON.stringify(body))
  }

  async send(body?: ResponseBody): Promise<void> {
    this.#assertOpen("send")
    this.#sent = true

    if (isBodyless(this.raw.statusCode)) {
      this.raw.removeHeader("content-length")
      await end(this.raw)
      return
    }

    if (this.#method === "HEAD") {
      await end(this.raw)
      return
    }

    if (body === undefined || body === null) {
      this.raw.setHeader("content-length", 0)
      await end(this.raw)
      return
    }

    if (typeof body === "string" || body instanceof Uint8Array) {
      if (this.getHeader("content-type") === undefined) {
        this.raw.setHeader(
          "content-type",
          typeof body === "string" ? "text/plain; charset=utf-8" : "application/octet-stream",
        )
      }
      this.raw.setHeader("content-length", Buffer.byteLength(body))
      await end(this.raw, body)
      return
    }

    if (typeof body === "object" && Symbol.asyncIterator in body) {
      if (this.getHeader("content-type") === undefined) {
        this.raw.setHeader("content-type", "application/octet-stream")
      }
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        if (this.raw.destroyed) return
        if (!this.raw.write(chunk)) {
          await new Promise<void>((resolve) => {
            const settle = (): void => {
              this.raw.off("drain", settle)
              this.raw.off("close", settle)
              resolve()
            }
            this.raw.once("drain", settle)
            this.raw.once("close", settle)
          })
        }
      }
      await end(this.raw)
      return
    }

    const serialized = JSON.stringify(body)
    if (this.getHeader("content-type") === undefined) {
      this.raw.setHeader("content-type", "application/json")
    }
    this.raw.setHeader("content-length", Buffer.byteLength(serialized))
    await end(this.raw, serialized)
  }

  #assertOpen(operation: string): void {
    if (!this.#sent && !this.raw.headersSent) return
    throw new Error(
      `Cannot call ${operation}() after the response was sent (${this.raw.statusCode}).`,
    )
  }
}

function end(response: ServerResponse, body?: Uint8Array | string): Promise<void> {
  if (response.destroyed || response.writableEnded) return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      response.off("close", done)
      response.off("error", done)
      resolve()
    }
    response.once("close", done)
    response.once("error", done)
    if (body === undefined) response.end(done)
    else response.end(body, done)
  })
}

function flatten(
  raw: NodeJS.Dict<string | string[]>,
): Readonly<Record<string, string | undefined>> {
  for (const key in raw) {
    if (Array.isArray(raw[key])) {
      const flattened: Record<string, string | undefined> = {}
      for (const inner of Object.keys(raw)) {
        const value = raw[inner]
        flattened[inner] = Array.isArray(value) ? value.join(", ") : value
      }
      return flattened
    }
  }
  return raw as Readonly<Record<string, string | undefined>>
}
