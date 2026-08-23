import { randomBytes } from "node:crypto"
import { connect, type Socket } from "node:net"
import { Application, Module, type ModuleRef } from "@latticejs/core"
import { acceptKey, defineSocket, HttpModule, SOCKETS } from "@latticejs/http"
import { afterEach, describe, expect, it, vi } from "vitest"

const BOOT = { silent: true, shutdownHooks: false } as const

/**
 * A miniature RFC 6455 client: handshake over a raw TCP socket, masked frames out,
 * unmasked frames in. Enough to exercise the server end to end without a dependency.
 */
class TinyClient {
  #socket!: Socket
  #buffer = Buffer.alloc(0)
  readonly messages: { kind: string; payload: Buffer }[] = []
  closeFrame: { code: number } | undefined
  refused: number | undefined

  async connect(port: number, path: string): Promise<void> {
    this.#socket = connect({ host: "127.0.0.1", port })
    await new Promise<void>((resolve) => this.#socket.once("connect", resolve))

    const key = randomBytes(16).toString("base64")
    this.#socket.write(
      `GET ${path} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Key: ${key}\r\n` +
        "Sec-WebSocket-Version: 13\r\n\r\n",
    )

    const response = await new Promise<string>((resolve, reject) => {
      let text = ""
      const onData = (chunk: Buffer) => {
        text += chunk.toString("latin1")
        const end = text.indexOf("\r\n\r\n")
        if (end === -1) return
        this.#socket.off("data", onData)
        // Anything after the header block is already frames.
        this.#buffer = Buffer.from(text.slice(end + 4), "latin1")
        resolve(text.slice(0, end))
      }
      this.#socket.on("data", onData)
      this.#socket.once("error", reject)
    })

    const status = Number(response.split(" ")[1])
    if (status !== 101) {
      this.refused = status
      return
    }
    expect(response).toContain(`Sec-WebSocket-Accept: ${acceptKey(key)}`)

    this.#socket.on("data", (chunk) => this.#feed(chunk))
    this.#feed(Buffer.alloc(0))
  }

  sendText(text: string): void {
    this.#send(0x1, Buffer.from(text, "utf8"))
  }

  sendClose(code = 1000): void {
    const payload = Buffer.alloc(2)
    payload.writeUInt16BE(code, 0)
    this.#send(0x8, payload)
  }

  /** Sends an unmasked frame — a protocol violation the server must reject. */
  sendUnmasked(text: string): void {
    const payload = Buffer.from(text, "utf8")
    this.#socket.write(Buffer.concat([Buffer.from([0x81, payload.byteLength]), payload]))
  }

  destroy(): void {
    this.#socket.destroy()
  }

  #send(opcode: number, payload: Buffer): void {
    const mask = randomBytes(4)
    const masked = Buffer.from(payload)
    for (let index = 0; index < masked.byteLength; index += 1) {
      masked[index] = (masked[index] as number) ^ (mask[index % 4] as number)
    }
    const header =
      payload.byteLength < 126
        ? Buffer.from([0x80 | opcode, 0x80 | payload.byteLength])
        : (() => {
            const extended = Buffer.alloc(4)
            extended[0] = 0x80 | opcode
            extended[1] = 0x80 | 126
            extended.writeUInt16BE(payload.byteLength, 2)
            return extended
          })()
    this.#socket.write(Buffer.concat([header, mask, masked]))
  }

  #feed(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk])
    for (;;) {
      if (this.#buffer.byteLength < 2) return
      const opcode = (this.#buffer[0] as number) & 0x0f
      let length = (this.#buffer[1] as number) & 0x7f
      let offset = 2
      if (length === 126) {
        if (this.#buffer.byteLength < 4) return
        length = this.#buffer.readUInt16BE(2)
        offset = 4
      }
      if (this.#buffer.byteLength < offset + length) return
      const payload = this.#buffer.subarray(offset, offset + length)
      this.#buffer = this.#buffer.subarray(offset + length)

      if (opcode === 0x8) {
        this.closeFrame = { code: payload.byteLength >= 2 ? payload.readUInt16BE(0) : 1005 }
      } else {
        this.messages.push({
          kind: opcode === 0x1 ? "text" : `op${opcode}`,
          payload: Buffer.from(payload),
        })
      }
    }
  }
}

describe("WebSockets", () => {
  const apps: { close(): Promise<void> }[] = []
  const clients: TinyClient[] = []

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy()
    await Promise.all(apps.splice(0).map((app) => app.close()))
  })

  async function serve(sockets: Parameters<typeof defineSocket>[0][]) {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ sockets: sockets.map(defineSocket) })],
    })
    class AppModule {}

    const app = await Application.create(AppModule as ModuleRef, BOOT)
    const [address] = await app.listen(0, "127.0.0.1")
    apps.push(app)
    if (address === undefined) throw new Error("listen() returned no address")
    return { app, port: address.port as number }
  }

  async function client(port: number, path: string): Promise<TinyClient> {
    const tiny = new TinyClient()
    clients.push(tiny)
    await tiny.connect(port, path)
    return tiny
  }

  it("handshakes, echoes messages, and answers the closing handshake", async () => {
    const { port } = await serve([
      {
        path: "/ws/echo",
        onMessage: (socket, data) => socket.send(`echo:${String(data)}`),
      },
    ])

    const ws = await client(port, "/ws/echo")
    ws.sendText("hello")

    await vi.waitFor(() => {
      expect(ws.messages.map((m) => m.payload.toString())).toEqual(["echo:hello"])
    })

    ws.sendClose(1000)
    await vi.waitFor(() => {
      expect(ws.closeFrame?.code).toBe(1000)
    })
  })

  it("refuses unknown paths with 404 and failed authorization with 401", async () => {
    const { port } = await serve([
      { path: "/ws/private", authorize: ({ query }) => query["token"] === "secret" },
    ])

    const lost = await client(port, "/ws/nope")
    expect(lost.refused).toBe(404)

    const denied = await client(port, "/ws/private")
    expect(denied.refused).toBe(401)

    const granted = await client(port, "/ws/private?token=secret")
    expect(granted.refused).toBeUndefined()
  })

  it("broadcasts to rooms across connections", async () => {
    const { port } = await serve([
      {
        path: "/ws/chat",
        onConnect: (socket) => socket.join("lobby"),
        onMessage: (_socket, data, { hub }) => hub.to("lobby").send(String(data)),
      },
    ])

    const first = await client(port, "/ws/chat")
    const second = await client(port, "/ws/chat")
    first.sendText("hi all")

    await vi.waitFor(() => {
      expect(second.messages.map((m) => m.payload.toString())).toEqual(["hi all"])
      expect(first.messages.map((m) => m.payload.toString())).toEqual(["hi all"])
    })
  })

  it("supports server-initiated pushes through the SOCKETS token", async () => {
    const { app, port } = await serve([
      { path: "/ws/feed", onConnect: (socket) => socket.join("news") },
    ])

    const ws = await client(port, "/ws/feed")
    const sockets = await (app as unknown as { resolve: (t: unknown) => Promise<unknown> }).resolve(
      SOCKETS,
    )
    await vi.waitFor(() => {
      expect((sockets as { hub(p: string): { size: number } }).hub("/ws/feed").size).toBe(1)
    })
    ;(sockets as { hub(p: string): { to(r: string): { send(d: object): void } } })
      .hub("/ws/feed")
      .to("news")
      .send({ headline: "graph all the things" })

    await vi.waitFor(() => {
      expect(JSON.parse(ws.messages[0]?.payload.toString() ?? "{}")).toEqual({
        headline: "graph all the things",
      })
    })
  })

  it("closes the connection on an unmasked client frame (1002)", async () => {
    const closes: number[] = []
    const { port } = await serve([
      { path: "/ws/strict", onClose: (_socket, code) => void closes.push(code) },
    ])

    const ws = await client(port, "/ws/strict")
    ws.sendUnmasked("cheat")

    await vi.waitFor(() => {
      expect(ws.closeFrame?.code).toBe(1002)
      expect(closes).toEqual([1002])
    })
  })

  it("puts socket endpoints in the graph as WS routes", async () => {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ sockets: [defineSocket({ path: "/ws/x" })] })],
    })
    class AppModule {}

    const { graph } = await Application.inspect(AppModule as ModuleRef)
    expect(graph.routes.find((route) => route.id === "route:WS /ws/x")).toMatchObject({
      method: "WS",
      path: "/ws/x",
    })
  })
})
