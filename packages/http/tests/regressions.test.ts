import { randomBytes } from "node:crypto"
import { connect, type Socket } from "node:net"
import { PassThrough } from "node:stream"
import { Application, Module, type ModuleRef, token } from "@latticejs/core"
import { dto, integer, string } from "@latticejs/data"
import {
  acceptKey,
  Contract,
  Controller,
  clientAddress,
  cors,
  createTestServer,
  defineSocket,
  Get,
  HttpCode,
  type HttpContext,
  HttpModule,
  joinPath,
  MemoryRateLimitStore,
  named,
  negotiateEncoding,
  type OpenApiDocument,
  openApiDocument,
  Post,
  parseCookies,
  parsePattern,
  parseQuery,
  RadixTree,
  readCorrelation,
  routes,
  serializeCookie,
  signValue,
  type TestServer,
  Use,
  verifyValue,
} from "@latticejs/http"
import { afterEach, describe, expect, it, vi } from "vitest"
import { encodeClose, FrameParser, OPCODE } from "../src/websocket/frame.js"
import { SocketHub, WebSocketConnection } from "../src/websocket/socket.js"

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

async function serve(root: ModuleRef) {
  const server = await createTestServer(root)
  servers.push(server)
  return server
}

function makeMaskedFrame(
  opcode: number,
  payload: Buffer,
  options: { fin?: boolean; rsv?: number; force64Msb?: boolean } = {},
): Buffer {
  const fin = options.fin ?? true
  const rsv = options.rsv ?? 0
  const first = (fin ? 0x80 : 0) | rsv | opcode
  const mask = randomBytes(4)
  const masked = Buffer.from(payload)
  for (let i = 0; i < masked.byteLength; i += 1) {
    masked[i] = (masked[i] as number) ^ (mask[i % 4] as number)
  }

  let header: Buffer
  if (options.force64Msb === true) {
    header = Buffer.alloc(10)
    header[0] = first
    header[1] = 0x80 | 127
    header[2] = 0x80
  } else if (payload.byteLength < 126) {
    header = Buffer.from([first, 0x80 | payload.byteLength])
  } else {
    header = Buffer.alloc(4)
    header[0] = first
    header[1] = 0x80 | 126
    header.writeUInt16BE(payload.byteLength, 2)
  }

  return Buffer.concat([header, mask, masked])
}

describe("HTTP adapter, transport & contract regressions", () => {
  it("supports query contracts via NodeRequest query setter", async () => {
    const ListQuery = dto(
      {
        q: string().min(1),
        page: string().default("1"),
      },
      { name: "ListQuery" },
    )

    const api = routes("/search").get("/", { query: ListQuery }, (ctx) => ({
      q: ctx.request.query.q,
      page: ctx.request.query.page,
    }))

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class AppModule {}

    const server = await serve(AppModule)
    const ok = await server.fetch("/search?q=lattice")
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ q: "lattice", page: "1" })

    const bad = await server.fetch("/search")
    expect(bad.status).toBe(422)
  })

  it("preserves explicit status(200) on POST and null responses", async () => {
    const api = routes("/explicit")
      .post("/ok", (ctx) => {
        ctx.response.status(200)
        return { kept: true }
      })
      .get("/null", (ctx) => {
        ctx.response.status(200)
        return null
      })

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class AppModule {}

    const server = await serve(AppModule)
    const post = await server.fetch("/explicit/ok", { method: "POST" })
    expect(post.status).toBe(200)
    expect(await post.json()).toEqual({ kept: true })

    const empty = await server.fetch("/explicit/null")
    expect(empty.status).toBe(200)
  })

  it("falls back HEAD to GET and preserves Content-Length (RFC 9110 §9.3.2)", async () => {
    const api = routes("/items").get("/", () => ({ hello: "world" }))

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class AppModule {}

    const server = await serve(AppModule)
    const head = await server.fetch("/items", { method: "HEAD" })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe("")
    expect(head.headers.get("content-type")).toBe("application/json")
    expect(Number(head.headers.get("content-length"))).toBe(
      Buffer.byteLength(JSON.stringify({ hello: "world" })),
    )
  })

  it("sets application/json content-type on error responses even if handler set text/html", async () => {
    const api = routes("/fail").get("/", (ctx) => {
      ctx.response.type("text/html")
      throw new Error("boom")
    })

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class AppModule {}

    const server = await serve(AppModule)
    const res = await server.fetch("/fail")
    expect(res.status).toBe(500)
    expect(res.headers.get("content-type")).toContain("application/json")
  })

  it("weakens strong ETag on compression, respects handler ETag, and skips no-transform", async () => {
    const api = routes("/assets")
      .get("/strong", () => ({ payload: "a".repeat(2048) }))
      .get("/custom-etag", (ctx) => {
        ctx.response.header("etag", '"custom-123"')
        return { ok: true }
      })
      .get("/no-transform", (ctx) => {
        ctx.response.header("cache-control", "public, no-transform")
        return { payload: "b".repeat(2048) }
      })

    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({
          routes: [api],
          etag: { strength: "strong" },
          compression: { threshold: 256 },
        }),
      ],
    })
    class AppModule {}

    const server = await serve(AppModule)

    const compressed = await server.fetch("/assets/strong", {
      headers: { "accept-encoding": "gzip" },
    })
    expect(compressed.headers.get("content-encoding")).toBe("gzip")
    expect(compressed.headers.get("etag")).toMatch(/^W\/"/)

    const custom = await server.fetch("/assets/custom-etag")
    expect(custom.headers.get("etag")).toBe('"custom-123"')

    const custom304 = await server.fetch("/assets/custom-etag", {
      headers: { "if-none-match": '"custom-123"' },
    })
    expect(custom304.status).toBe(304)

    const noTransform = await server.fetch("/assets/no-transform", {
      headers: { "accept-encoding": "gzip" },
    })
    expect(noTransform.headers.get("content-encoding")).toBeNull()
  })

  it("propagates requestId trustInbound and header options and validates inbound characters", async () => {
    const api = routes("/rid").get("/", (ctx) => ({ requestId: ctx.requestId }))

    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({
          routes: [api],
          requestId: { header: "x-corr-id", trustInbound: false },
        }),
      ],
    })
    class UntrustedApp {}

    const server = await serve(UntrustedApp)
    const res = await server.fetch("/rid", { headers: { "x-corr-id": "spoofed_id" } })
    const echoed = res.headers.get("x-corr-id")
    expect(echoed).not.toBe("spoofed_id")
    expect(echoed).toMatch(/^req_/)

    // Rejects all-zero traceparent and invalid characters in requestId
    expect(
      readCorrelation({
        traceparent: "00-00000000000000000000000000000000-0000000000000001-01",
      }),
    ).toBeUndefined()
    expect(
      readCorrelation({
        traceparent: "00-00000000000000000000000000000001-0000000000000000-01",
      }),
    ).toBeUndefined()
    expect(readCorrelation({ "x-request-id": "bad\r\ninjected" })).toBeUndefined()
  })
})

describe("request/response parsing & router regressions", () => {
  it("handles prototype-named keys in parseQuery and parseCookies, and single quote cookie", () => {
    const q = parseQuery("/x?toString=1&constructor=2&prototype=3&ok=yes")
    expect(q["toString"]).toBe("1")
    expect(q["constructor"]).toBeUndefined()
    expect(q["prototype"]).toBeUndefined()
    expect(q["ok"]).toBe("yes")

    const c = parseCookies('toString=abc; quote="')
    expect(c["toString"]).toBe("abc")
    expect(c["quote"]).toBe('"')
  })

  it("validates serializeCookie domain, path, maxAge and expires", () => {
    expect(() => serializeCookie("a", "b", { domain: "evil.com; HttpOnly" })).toThrow(TypeError)
    expect(() => serializeCookie("a", "b", { path: "/\r\nX-Bad: 1" })).toThrow(TypeError)
    expect(() => serializeCookie("a", "b", { maxAge: Number.NaN })).toThrow(TypeError)
    expect(() => serializeCookie("a", "b", { expires: new Date("invalid") })).toThrow(TypeError)
  })

  it("handles clientAddress when hops.length < depth or proxyDepth <= 0", () => {
    expect(
      clientAddress({ "x-forwarded-for": "1.2.3.4" }, "10.0.0.1", {
        trustProxy: true,
        proxyDepth: 2,
      }),
    ).toBe("10.0.0.1")
    expect(
      clientAddress({ "x-forwarded-for": "1.2.3.4" }, "10.0.0.1", {
        trustProxy: true,
        proxyDepth: 0,
      }),
    ).toBe("10.0.0.1")
  })

  it("joins paths without leading slash and rejects sub-segment params", () => {
    expect(joinPath("/users", "profile")).toBe("/users/profile")
    expect(() => parsePattern("/files/:id.json")).toThrowError(/trailing characters/)
    expect(() => parsePattern("/files/pre:id")).toThrowError(/segment boundary/)
  })

  it("collects allowedMethods across static and param branches", () => {
    const tree = new RadixTree<string>()
    tree.add("GET", "/users/new", "static")
    tree.add("POST", "/users/:id", "param")
    expect(tree.allowedMethods("/users/new")).toEqual(["GET", "POST"])
  })

  it("deep-clones inherited controller route metadata so subclasses do not mutate base routes", async () => {
    const baseStage = named("base", (_ctx, next) => next())
    const subStage = named("sub", (_ctx, next) => next())

    @Controller("/base")
    class BaseController {
      @Get("/ping")
      @Use(baseStage)
      ping(): unknown {
        return { from: "base" }
      }
    }

    @Controller("/sub")
    class SubController extends BaseController {
      @Get("/ping")
      @Use(subStage)
      override ping(): unknown {
        return { from: "sub" }
      }
    }

    @Module({
      name: "app",
      imports: [HttpModule.forRoot({})],
      controllers: [BaseController, SubController],
    })
    class AppModule {}

    const server = await serve(AppModule)
    expect(await (await server.fetch("/base/ping")).json()).toEqual({ from: "base" })
    expect(await (await server.fetch("/sub/ping")).json()).toEqual({ from: "sub" })
  })
})

describe("middleware, health & OpenAPI regressions", () => {
  it("handles CORS origin: '*', stateful regex, non-preflight OPTIONS, and credentialed '*' rejection", async () => {
    expect(() => cors({ origin: "*", credentials: true })).toThrow(TypeError)

    const api = routes("/cors").options("/custom", () => ({ custom: true }))
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ routes: [api], cors: { origin: "*" } })],
    })
    class WildcardModule {}

    const server = await serve(WildcardModule)
    const res = await server.fetch("/cors/custom", {
      method: "OPTIONS",
      headers: { origin: "https://any.example.com" },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ custom: true })
    expect(res.headers.get("access-control-allow-origin")).toBe("*")
    expect(res.headers.get("vary")).toBeNull()
  })

  it("handles rate-limit limit=0, maxEntries eviction, and clock skew", () => {
    const zero = new MemoryRateLimitStore(0, 1000, "fixed-window")
    try {
      expect(zero.consume("k", 1, 1000).allowed).toBe(false)
    } finally {
      zero.close()
    }

    const bounded = new MemoryRateLimitStore(5, 60_000, "token-bucket", 2)
    try {
      expect(bounded.consume("a", 1, 1000).allowed).toBe(true)
      expect(bounded.consume("b", 1, 1000).allowed).toBe(true)
      expect(bounded.consume("c", 1, 1000).allowed).toBe(true)
      // Clock skew (now < updatedAt) must not corrupt tokens
      expect(bounded.consume("c", 1, 500).allowed).toBe(true)
    } finally {
      bounded.close()
    }
  })

  it("verifies signed empty strings and ignores unknown body without draining stream", async () => {
    const signedEmpty = signValue("", "secret")
    expect(verifyValue(signedEmpty, ["secret"])).toBe("")

    const api = routes("/upload").post("/", async (ctx) => {
      const chunks: Uint8Array[] = []
      for await (const chunk of ctx.request.stream()) chunks.push(chunk)
      return { bytes: Buffer.concat(chunks).toString("utf8") }
    })

    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ routes: [api], bodyParser: { unknown: "ignore" } })],
    })
    class UploadModule {}

    const server = await serve(UploadModule)
    const res = await server.fetch("/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: "streamed-payload",
    })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ bytes: "streamed-payload" })
  })

  it("merges CSP directives onto DEFAULT_CSP and negotiates uppercase Q=", async () => {
    expect(negotiateEncoding("gzip;Q=0.8, br;Q=0.9", ["br", "gzip"])).toBe("br")

    const api = routes("/sec").get("/", () => ({ ok: true }))
    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({
          routes: [api],
          security: {
            contentSecurityPolicy: {
              directives: { "script-src": ["'self'", "https://cdn.example.com"] },
            },
          },
        }),
      ],
    })
    class SecModule {}

    const server = await serve(SecModule)
    const res = await server.fetch("/sec")
    const csp = res.headers.get("content-security-policy") ?? ""
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self' https://cdn.example.com")
    expect(csp).toContain("object-src 'none'")
  })

  it("catches synchronous throws in onHealthCheck and reports 503", async () => {
    const THROWING = token<{ onHealthCheck(): boolean }>("ThrowingDep")

    @Module({
      name: "app",
      imports: [HttpModule.forRoot({})],
      providers: [
        {
          provide: THROWING,
          useValue: {
            onHealthCheck: () => {
              throw new Error("sync boom")
            },
          },
        },
      ],
      exports: [THROWING],
    })
    class AppModule {}

    const server = await serve(AppModule)
    const res = await server.fetch("/health")
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({
      status: "unhealthy",
      checks: { ThrowingDep: "unhealthy" },
    })
  })

  it("emits accurate OpenAPI status codes, path params without contract.params, and conditional 422", async () => {
    const Resp = dto({ id: integer() }, { name: "Item" })

    @Controller("/things")
    class ThingController {
      @Get("/:thingId")
      @Contract({ response: Resp })
      find(_ctx: HttpContext): unknown {
        return { id: 1 }
      }

      @Post()
      @HttpCode(202)
      create(): unknown {
        return { accepted: true }
      }
    }

    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ openapi: {} })],
      controllers: [ThingController],
    })
    class AppModule {}

    const server = await serve(AppModule)
    const doc = openApiDocument(server.app.graph) as OpenApiDocument

    const getOp = doc.paths["/things/{thingId}"]?.["get"] as {
      parameters: { name: string; in: string; required: boolean }[]
      responses: Record<string, unknown>
    }
    expect(getOp.parameters).toEqual([
      { name: "thingId", in: "path", required: true, schema: { type: "string" } },
    ])
    expect(getOp.responses["200"]).toBeDefined()
    expect(getOp.responses["422"]).toBeUndefined()

    const postOp = doc.paths["/things"]?.["post"] as { responses: Record<string, unknown> }
    expect(postOp.responses["202"]).toBeDefined()
  })
})

describe("WebSocket RFC 6455 & hardening regressions", () => {
  it("enforces maxMessageBytes incrementally on fragments and validates RSV, control frames, UTF-8 and close codes", () => {
    const parser = new FrameParser(10)
    const frag1 = makeMaskedFrame(OPCODE.TEXT, Buffer.from("123456"), { fin: false })
    const frag2 = makeMaskedFrame(OPCODE.CONTINUATION, Buffer.from("78901"), { fin: false })
    expect(parser.feed(frag1)).toEqual({ messages: [] })
    expect(parser.feed(frag2)).toEqual({
      failure: { code: 1009, reason: "Message too large." },
    })

    // Non-zero RSV
    expect(
      new FrameParser().feed(makeMaskedFrame(OPCODE.TEXT, Buffer.from("a"), { rsv: 0x40 })),
    ).toEqual({
      failure: { code: 1002, reason: "Non-zero RSV bits without negotiated extension." },
    })

    // Fragmented control frame
    expect(
      new FrameParser().feed(makeMaskedFrame(OPCODE.PING, Buffer.from("a"), { fin: false })),
    ).toEqual({
      failure: { code: 1002, reason: "Control frames must not be fragmented." },
    })

    // 64-bit MSB=1
    expect(
      new FrameParser().feed(makeMaskedFrame(OPCODE.BINARY, Buffer.alloc(0), { force64Msb: true })),
    ).toEqual({
      failure: { code: 1002, reason: "64-bit payload length must have MSB 0." },
    })

    // Invalid UTF-8 in text frame -> 1007
    expect(new FrameParser().feed(makeMaskedFrame(OPCODE.TEXT, Buffer.from([0xff, 0xfe])))).toEqual(
      {
        failure: { code: 1007, reason: "Invalid UTF-8 in text frame." },
      },
    )

    // 1-byte close frame -> 1002
    expect(new FrameParser().feed(makeMaskedFrame(OPCODE.CLOSE, Buffer.from([0x03])))).toEqual({
      failure: { code: 1002, reason: "Close frame payload cannot be 1 byte." },
    })

    // Invalid close code in encodeClose
    expect(() => encodeClose(1005)).toThrow(RangeError)
  })

  it("guards join() on closed socket and ping() > 125 bytes", () => {
    const hub = new SocketHub()
    const stream = new PassThrough()
    const conn = new WebSocketConnection({
      id: "ws_1",
      path: "/ws",
      query: {},
      headers: {},
      stream,
      hub,
    })

    expect(() => conn.ping(Buffer.alloc(126))).toThrow(RangeError)

    conn.markClosed()
    conn.join("room")
    expect(conn.rooms.size).toBe(0)
  })

  it("returns 426 for unsupported Sec-WebSocket-Version, 403 for disallowed origin, and processes upgrade head", async () => {
    const received: string[] = []
    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({
          sockets: [
            defineSocket({
              path: "/ws/head",
              allowedOrigins: ["https://allowed.example.com"],
              onMessage: (_socket, data) => {
                received.push(String(data))
              },
            }),
          ],
        }),
      ],
    })
    class AppModule {}

    const app = await Application.create(AppModule as ModuleRef, {
      silent: true,
      shutdownHooks: false,
    })
    const [address] = await app.listen(0, "127.0.0.1")
    const port = (address as { port: number }).port

    const rawRequest = (payload: Buffer): Promise<string> =>
      new Promise((resolve, reject) => {
        const sock: Socket = connect({ host: "127.0.0.1", port })
        let data = ""
        sock.once("connect", () => sock.write(payload))
        sock.on("data", (chunk) => {
          data += chunk.toString("latin1")
          if (data.includes("\r\n\r\n")) {
            sock.destroy()
            resolve(data)
          }
        })
        sock.once("error", reject)
      })

    try {
      const key = randomBytes(16).toString("base64")

      // Unsupported version -> 426 with Sec-WebSocket-Version: 13
      const badVer = await rawRequest(
        Buffer.from(
          "GET /ws/head HTTP/1.1\r\n" +
            `Host: 127.0.0.1:${port}\r\n` +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            `Sec-WebSocket-Key: ${key}\r\n` +
            "Sec-WebSocket-Version: 8\r\n\r\n",
        ),
      )
      expect(badVer).toContain("426 Upgrade Required")
      expect(badVer).toContain("Sec-WebSocket-Version: 13")

      // Disallowed origin -> 403
      const badOrigin = await rawRequest(
        Buffer.from(
          "GET /ws/head HTTP/1.1\r\n" +
            `Host: 127.0.0.1:${port}\r\n` +
            "Origin: https://evil.example.com\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            `Sec-WebSocket-Key: ${key}\r\n` +
            "Sec-WebSocket-Version: 13\r\n\r\n",
        ),
      )
      expect(badOrigin).toContain("403 Forbidden")

      // Pipelined head frame in same TCP write as upgrade handshake
      const headFrame = makeMaskedFrame(OPCODE.TEXT, Buffer.from("pipelined-hello"))
      const upgradeReq = Buffer.from(
        "GET /ws/head HTTP/1.1\r\n" +
          `Host: 127.0.0.1:${port}\r\n` +
          "Origin: https://allowed.example.com\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          `Sec-WebSocket-Key: ${key}\r\n` +
          "Sec-WebSocket-Version: 13\r\n\r\n",
      )
      const okSock = connect({ host: "127.0.0.1", port })
      await new Promise<void>((resolve) => okSock.once("connect", resolve))
      okSock.write(Buffer.concat([upgradeReq, headFrame]))

      const responseHead = await new Promise<string>((resolve) => {
        let buf = ""
        okSock.on("data", (chunk) => {
          buf += chunk.toString("latin1")
          if (buf.includes("\r\n\r\n")) resolve(buf)
        })
      })
      expect(responseHead).toContain(`Sec-WebSocket-Accept: ${acceptKey(key)}`)

      await vi.waitFor(() => {
        expect(received).toEqual(["pipelined-hello"])
      })
      okSock.destroy()
    } finally {
      await app.close()
    }
  })
})
