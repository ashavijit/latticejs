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
} from "@latticejs/http"
import {
  clientAddress,
  isBodyless,
  normalizePath,
  parseQuery,
  serializeCookie,
} from "@latticejs/http"

/** Minimal structural surface of `Bun.Server` so Node typechecking stays dependency-free. */
export interface BunServerLike {
  readonly port: number
  readonly hostname: string
  readonly url: URL
  stop(closeActiveConnections?: boolean): void | Promise<void>
  requestIP?(request: Request): { address: string } | null
}

/** Structural options passed to `Bun.serve`. */
export interface BunServeOptions {
  port: number
  hostname: string
  fetch: (request: Request, server: BunServerLike) => Response | Promise<Response>
}

export type BunServeFn = (options: BunServeOptions) => BunServerLike | Promise<BunServerLike>

export interface BunAdapterOptions extends AdapterOptions {
  /** Custom `Bun.serve` implementation (defaults to `globalThis.Bun.serve`). */
  serve?: BunServeFn
}

/**
 * Runs the Lattice pipeline on `Bun.serve()` using Web standard `Request`/`Response`
 * objects with zero Node HTTP emulation overhead when running under Bun.
 */
export class BunHttpAdapter implements HttpAdapter {
  readonly name = "bun"
  readonly #options: BunAdapterOptions
  #dispatch: Dispatch | undefined
  #server: BunServerLike | undefined

  constructor(options: BunAdapterOptions = {}) {
    this.#options = options
  }

  bind(dispatch: Dispatch): void {
    this.#dispatch = dispatch
  }

  async listen(options: ListenOptions): Promise<TransportAddress> {
    if (this.#dispatch === undefined) {
      throw new Error("BunHttpAdapter.listen() was called before bind().")
    }

    const serve = resolveBunServe(this.#options.serve)
    const dispatch = this.#dispatch

    this.#server = await serve({
      port: options.port,
      hostname: options.host,
      fetch: async (request, server) => {
        const remoteIp = server.requestIP?.(request)?.address ?? ""
        const req = new BunAdapterRequest(request, this.#options, remoteIp)
        const res = new BunAdapterResponse(request.method)
        await dispatch(req, res)
        return res.toResponse()
      },
    })

    const boundHost =
      options.host === "0.0.0.0" || options.host === "::" ? "localhost" : this.#server.hostname
    const formattedHost =
      boundHost.includes(":") && !boundHost.startsWith("[") ? `[${boundHost}]` : boundHost
    const port = this.#server.port
    const url = port === 80 ? `http://${formattedHost}` : `http://${formattedHost}:${port}`

    return {
      protocol: "http",
      host: boundHost,
      port,
      url,
    }
  }

  async close(gracePeriodMs = 10_000): Promise<void> {
    if (this.#server === undefined) return
    const server = this.#server
    this.#server = undefined

    if (gracePeriodMs <= 0) {
      await server.stop(true)
      return
    }

    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        Promise.resolve(server.stop(false)),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            void Promise.resolve(server.stop(true)).finally(resolve)
          }, gracePeriodMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}

function resolveBunServe(custom?: BunServeFn): BunServeFn {
  if (custom !== undefined) return custom
  const globalBun = (globalThis as { Bun?: { serve?: BunServeFn } }).Bun
  if (typeof globalBun?.serve === "function") return globalBun.serve.bind(globalBun)
  throw new Error(
    "BunHttpAdapter requires the Bun runtime (globalThis.Bun.serve) or an explicit `serve` option.",
  )
}

const EMPTY: Readonly<Record<string, never>> = Object.freeze({})

class BunAdapterRequest implements HttpRequest {
  readonly method: string
  readonly url: string
  readonly path: string
  query: Readonly<Record<string, QueryValue>>
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly protocol: string
  readonly host: string
  readonly ip: string
  readonly raw: Request
  readonly signal: AbortSignal
  params: Readonly<Record<string, string>> = EMPTY
  body: unknown = undefined
  cookies: Readonly<Record<string, string>> = EMPTY

  constructor(request: Request, options: AdapterOptions, remoteIp: string) {
    this.raw = request
    this.signal = request.signal
    this.method = request.method
    const parsed = new URL(request.url)
    this.url = `${parsed.pathname}${parsed.search}`
    this.path = normalizePath(this.url)
    this.query = parseQuery(this.url)

    const headers: Record<string, string | undefined> = {}
    request.headers.forEach((value, key) => {
      const lower = key.toLowerCase()
      const prev = headers[lower]
      headers[lower] = prev === undefined ? value : `${prev}, ${value}`
    })
    this.headers = headers

    const forwarded = options.trustProxy === true ? headers["x-forwarded-proto"] : undefined
    this.protocol =
      forwarded?.split(",")[0]?.trim() ?? (parsed.protocol === "https:" ? "https" : "http")
    this.host = headers["host"] ?? parsed.host ?? "localhost"
    this.ip = clientAddress(headers, remoteIp, {
      ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
      ...(options.proxyDepth === undefined ? {} : { proxyDepth: options.proxyDepth }),
    })
  }

  header(name: string): string | undefined {
    return this.headers[name.toLowerCase()]
  }

  async *stream(): AsyncIterable<Uint8Array> {
    if (this.raw.body === null) return
    const reader = this.raw.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value !== undefined) yield value
      }
    } finally {
      reader.releaseLock()
    }
  }
}

class BunAdapterResponse implements HttpResponse {
  readonly raw: Headers
  readonly #method: string
  #statusCode = 200
  #sent = false
  #response: Response | undefined

  constructor(method: string) {
    this.raw = new Headers()
    this.#method = method
  }

  get statusCode(): number {
    return this.#statusCode
  }

  get sent(): boolean {
    return this.#sent
  }

  status(code: number): this {
    this.#assertOpen("status")
    this.#statusCode = code
    return this
  }

  header(name: string, value: string | readonly string[]): this {
    this.#assertOpen("header")
    this.raw.delete(name)
    if (Array.isArray(value)) {
      for (const item of value) this.raw.append(name, item)
    } else {
      this.raw.set(name, value as string)
    }
    return this
  }

  appendHeader(name: string, value: string): this {
    this.#assertOpen("appendHeader")
    this.raw.append(name, value)
    return this
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const lower = name.toLowerCase()
    if (lower === "set-cookie") {
      const list = this.raw.getSetCookie?.() ?? []
      return list.length === 0 ? undefined : list.length === 1 ? list[0] : list
    }
    return this.raw.get(name) ?? undefined
  }

  removeHeader(name: string): this {
    this.#assertOpen("removeHeader")
    this.raw.delete(name)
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

    if (isBodyless(this.#statusCode)) {
      this.raw.delete("content-length")
      this.#response = new Response(null, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (this.#method === "HEAD") {
      if (this.getHeader("content-type") === undefined && body !== undefined && body !== null) {
        if (typeof body === "string") this.raw.set("content-type", "text/plain; charset=utf-8")
        else if (body instanceof Uint8Array)
          this.raw.set("content-type", "application/octet-stream")
        else if (!(typeof body === "object" && Symbol.asyncIterator in body)) {
          this.raw.set("content-type", "application/json")
        }
      }
      this.#response = new Response(null, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (body === undefined || body === null) {
      this.#response = new Response(null, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (typeof body === "string") {
      if (this.getHeader("content-type") === undefined) {
        this.raw.set("content-type", "text/plain; charset=utf-8")
      }
      this.#response = new Response(body, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (body instanceof Uint8Array) {
      if (this.getHeader("content-type") === undefined) {
        this.raw.set("content-type", "application/octet-stream")
      }
      const copy = new Uint8Array(body.byteLength)
      copy.set(body)
      this.#response = new Response(copy, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (typeof body === "object" && Symbol.asyncIterator in body) {
      if (this.getHeader("content-type") === undefined) {
        this.raw.set("content-type", "application/octet-stream")
      }
      const iterator = (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await iterator.next()
          if (next.done) controller.close()
          else controller.enqueue(next.value)
        },
        async cancel() {
          await iterator.return?.()
        },
      })
      this.#response = new Response(stream, { status: this.#statusCode, headers: this.raw })
      return
    }

    if (this.getHeader("content-type") === undefined) {
      this.raw.set("content-type", "application/json")
    }
    this.#response = new Response(JSON.stringify(body), {
      status: this.#statusCode,
      headers: this.raw,
    })
  }

  toResponse(): Response {
    return this.#response ?? new Response(null, { status: this.#statusCode, headers: this.raw })
  }

  #assertOpen(operation: string): void {
    if (!this.#sent) return
    throw new Error(`Cannot call ${operation}() after the response was sent (${this.#statusCode}).`)
  }
}
