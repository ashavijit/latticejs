import type { IncomingMessage, ServerResponse } from "node:http"
import type { Socket } from "node:net"
import type { TransportAddress } from "@latticejs/core"
import type {
  AdapterOptions,
  Dispatch,
  HttpAdapter,
  ListenOptions,
  UpgradeHandler,
} from "@latticejs/http"
import {
  type CookieAttributes,
  clientAddress,
  type HttpRequest,
  type HttpResponse,
  isBodyless,
  normalizePath,
  parseQuery,
  type QueryValue,
  type ResponseBody,
  serializeCookie,
} from "@latticejs/http"
import Fastify, { type FastifyInstance } from "fastify"

export interface FastifyAdapterOptions extends AdapterOptions {
  /** A pre-configured instance — bring your own plugins, hooks and logger. */
  instance?: FastifyInstance
}

/**
 * Runs the Lattice pipeline on Fastify's server.
 *
 * The integration point is an `onRequest` hook plus `reply.hijack()`: the hook fires before
 * Fastify parses bodies or routes, and hijacking hands the raw response back to Lattice —
 * so Fastify contributes its server lifecycle, its plugin ecosystem and anything registered
 * on the instance, while routing, contracts, middleware and serialization stay exactly the
 * Lattice ones. Handlers, graphs and tests are identical across adapters, which is the
 * point of the abstraction.
 *
 * ```ts
 * HttpModule.forRoot({ adapter: new FastifyHttpAdapter() })
 * ```
 */
export class FastifyHttpAdapter implements HttpAdapter {
  readonly name = "fastify"
  readonly #options: FastifyAdapterOptions
  readonly #instance: FastifyInstance
  readonly #sockets = new Set<Socket>()
  #dispatch: Dispatch | undefined
  #upgradeHandler: UpgradeHandler | undefined
  #hookRegistered = false
  #connectionListenerRegistered = false

  constructor(options: FastifyAdapterOptions = {}) {
    this.#options = options
    this.#instance = options.instance ?? Fastify({ logger: false })
  }

  /** The Fastify instance, for registering ecosystem plugins before `listen`. */
  get instance(): FastifyInstance {
    return this.#instance
  }

  onUpgrade(handler: UpgradeHandler): void {
    if (this.#upgradeHandler !== undefined) {
      this.#instance.server.off("upgrade", this.#upgradeHandler)
    }
    this.#upgradeHandler = handler
    this.#instance.server.on("upgrade", handler)
  }

  bind(dispatch: Dispatch): void {
    this.#dispatch = dispatch
  }

  async listen(options: ListenOptions): Promise<TransportAddress> {
    if (this.#dispatch === undefined) {
      throw new Error("FastifyHttpAdapter.listen() was called before bind().")
    }

    if (this.#options.keepAliveTimeout !== undefined) {
      this.#instance.server.keepAliveTimeout = this.#options.keepAliveTimeout
    }
    if (this.#options.requestTimeout !== undefined) {
      this.#instance.server.requestTimeout = this.#options.requestTimeout
    }

    if (!this.#connectionListenerRegistered) {
      this.#connectionListenerRegistered = true
      this.#instance.server.on("connection", (socket: Socket) => {
        this.#sockets.add(socket)
        socket.once("close", () => this.#sockets.delete(socket))
      })
    }

    if (!this.#hookRegistered) {
      this.#hookRegistered = true
      this.#instance.addHook("onRequest", (request, reply) => {
        const dispatch = this.#dispatch
        if (dispatch === undefined) return

        reply.hijack()

        const abort = new AbortController()
        reply.raw.once("close", () => {
          if (!reply.raw.writableEnded) {
            abort.abort(new Error("Client disconnected before the response completed."))
          }
        })

        const handled = dispatch(
          new AdapterRequest(request.raw, this.#options, abort.signal),
          new AdapterResponse(reply.raw, request.raw.method ?? "GET"),
        )

        void handled
          .catch(() => undefined)
          .finally(() => {
            if (!request.raw.readableEnded) request.raw.resume()
          })
      })
    }

    const listenedUrl = await this.#instance.listen({ port: options.port, host: options.host })
    const parsed = new URL(listenedUrl)
    const protocol = parsed.protocol === "https:" ? "https" : "http"
    const port = parsed.port !== "" ? Number(parsed.port) : protocol === "https" ? 443 : 80
    const rawHost =
      parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
        ? parsed.hostname.slice(1, -1)
        : parsed.hostname
    const host = options.host === "0.0.0.0" || options.host === "::" ? "localhost" : rawHost
    const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
    const isDefaultPort =
      (protocol === "http" && port === 80) || (protocol === "https" && port === 443)
    const url = isDefaultPort
      ? `${protocol}://${formattedHost}`
      : `${protocol}://${formattedHost}:${port}`

    return {
      protocol,
      host,
      port,
      url,
    }
  }

  async close(gracePeriodMs = 10_000): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    if (gracePeriodMs >= 0) {
      timer = setTimeout(() => {
        for (const socket of this.#sockets) socket.destroy()
        this.#instance.server.closeAllConnections?.()
      }, gracePeriodMs)
      timer.unref?.()
    }

    try {
      await this.#instance.close()
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}

const EMPTY: Readonly<Record<string, never>> = Object.freeze({})

class AdapterRequest implements HttpRequest {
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

class AdapterResponse implements HttpResponse {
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
    else
      this.raw.setHeader(name, [
        ...(Array.isArray(existing) ? existing : [String(existing)]),
        value,
      ])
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
      if (this.getHeader("content-length") === undefined && body !== undefined && body !== null) {
        if (typeof body === "string") {
          if (this.getHeader("content-type") === undefined)
            this.raw.setHeader("content-type", "text/plain; charset=utf-8")
          this.raw.setHeader("content-length", Buffer.byteLength(body))
        } else if (body instanceof Uint8Array) {
          if (this.getHeader("content-type") === undefined)
            this.raw.setHeader("content-type", "application/octet-stream")
          this.raw.setHeader("content-length", body.byteLength)
        } else if (!(typeof body === "object" && Symbol.asyncIterator in body)) {
          const serialized = JSON.stringify(body)
          if (this.getHeader("content-type") === undefined)
            this.raw.setHeader("content-type", "application/json")
          this.raw.setHeader("content-length", Buffer.byteLength(serialized))
        }
      }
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
      try {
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
      } catch (error) {
        if (!this.raw.destroyed) this.raw.destroy()
        throw error
      }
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
