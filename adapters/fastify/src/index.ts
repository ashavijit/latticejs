import type { IncomingMessage, ServerResponse } from "node:http"
import type { TransportAddress } from "@latticejs/core"
import type { AdapterOptions, Dispatch, HttpAdapter, ListenOptions } from "@latticejs/http"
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
  #dispatch: Dispatch | undefined

  constructor(options: FastifyAdapterOptions = {}) {
    this.#options = options
    this.#instance = options.instance ?? Fastify({ logger: false })
  }

  /** The Fastify instance, for registering ecosystem plugins before `listen`. */
  get instance(): FastifyInstance {
    return this.#instance
  }

  bind(dispatch: Dispatch): void {
    this.#dispatch = dispatch
  }

  async listen(options: ListenOptions): Promise<TransportAddress> {
    const dispatch = this.#dispatch
    if (dispatch === undefined) {
      throw new Error("FastifyHttpAdapter.listen() was called before bind().")
    }

    this.#instance.addHook("onRequest", (request, reply) => {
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

      void handled.finally(() => {
        if (!request.raw.readableEnded) request.raw.resume()
      })
    })

    const url = await this.#instance.listen({ port: options.port, host: options.host })
    const parsed = new URL(url)
    const host = options.host === "0.0.0.0" || options.host === "::" ? "localhost" : parsed.hostname

    return {
      protocol: "http",
      host,
      port: Number(parsed.port),
      url: `http://${host}:${parsed.port}`,
    }
  }

  async close(): Promise<void> {
    await this.#instance.close()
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
    this.protocol = forwarded?.split(",")[0]?.trim() ?? "http"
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
    return this.#sent
  }

  status(code: number): this {
    this.raw.statusCode = code
    return this
  }

  header(name: string, value: string | readonly string[]): this {
    this.raw.setHeader(name, value as string | string[])
    return this
  }

  appendHeader(name: string, value: string): this {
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
    this.#sent = true

    if (
      isBodyless(this.raw.statusCode) ||
      this.#method === "HEAD" ||
      body === undefined ||
      body === null
    ) {
      if (!isBodyless(this.raw.statusCode) && this.#method !== "HEAD") {
        this.raw.setHeader("content-length", 0)
      }
      await end(this.raw)
      return
    }

    if (typeof body === "string" || body instanceof Uint8Array) {
      const buffer = typeof body === "string" ? Buffer.from(body, "utf8") : body
      if (this.getHeader("content-type") === undefined) {
        this.type(
          typeof body === "string" ? "text/plain; charset=utf-8" : "application/octet-stream",
        )
      }
      this.raw.setHeader("content-length", buffer.byteLength)
      await end(this.raw, buffer)
      return
    }

    if (typeof body === "object" && Symbol.asyncIterator in body) {
      if (this.getHeader("content-type") === undefined) this.type("application/octet-stream")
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

    const serialized = Buffer.from(JSON.stringify(body), "utf8")
    if (this.getHeader("content-type") === undefined) this.type("application/json")
    this.raw.setHeader("content-length", serialized.byteLength)
    await end(this.raw, serialized)
  }
}

function end(response: ServerResponse, body?: Uint8Array): Promise<void> {
  return new Promise((resolve) => {
    if (body === undefined) response.end(resolve)
    else response.end(body, resolve)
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
