import { createServer, type Server, type Socket } from "node:net"
import { NatsClient, NatsEventBridge } from "@latticejs/adapter-nats"
import { string, uuid } from "@latticejs/data"
import { EventBus, event } from "@latticejs/events"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

/**
 * A miniature core-NATS server: INFO on connect, CONNECT/PING/PONG, SUB registration and
 * MSG fan-out on PUB. Enough to exercise the client's framing and the bridge end to end;
 * `NATS_URL` swaps in a genuine server (CI provides one).
 */
class FakeNats {
  readonly #subs = new Map<Socket, Map<number, string>>()
  #server: Server | undefined
  port = 0

  async listen(): Promise<number> {
    this.#server = createServer((socket) => {
      this.#subs.set(socket, new Map())
      socket.write('INFO {"server_id":"fake","version":"0.0.0"}\r\n')

      let buffer = Buffer.alloc(0)
      let pending: { size: number; subject: string } | undefined

      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk])

        for (;;) {
          if (pending !== undefined) {
            if (buffer.byteLength < pending.size + 2) return
            const payload = buffer.subarray(0, pending.size)
            buffer = buffer.subarray(pending.size + 2)
            this.#fanOut(pending.subject, payload)
            pending = undefined
            continue
          }

          const lineEnd = buffer.indexOf("\r\n")
          if (lineEnd === -1) return
          const line = buffer.toString("utf8", 0, lineEnd)
          buffer = buffer.subarray(lineEnd + 2)

          if (line.startsWith("PUB ")) {
            const [, subject = "", size = "0"] = line.split(" ")
            pending = { subject, size: Number(size) }
          } else if (line.startsWith("SUB ")) {
            const [, subject = "", sid = "0"] = line.split(" ")
            this.#subs.get(socket)?.set(Number(sid), subject)
          } else if (line === "PING") {
            socket.write("PONG\r\n")
          }
        }
      })

      socket.on("close", () => this.#subs.delete(socket))
      socket.on("error", () => undefined)
    })

    await new Promise<void>((resolve) => {
      this.#server?.listen(0, "127.0.0.1", resolve)
    })
    const address = this.#server?.address()
    this.port = typeof address === "object" && address !== null ? address.port : 0
    return this.port
  }

  #fanOut(subject: string, payload: Buffer): void {
    for (const [socket, sids] of this.#subs) {
      for (const [sid, subscribed] of sids) {
        if (subscribed !== subject) continue
        socket.write(
          Buffer.concat([
            Buffer.from(`MSG ${subject} ${sid} ${payload.byteLength}\r\n`),
            payload,
            Buffer.from("\r\n"),
          ]),
        )
      }
    }
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server?.close(() => resolve())
    })
  }
}

const externalUrl = process.env["NATS_URL"]
let fake: FakeNats | undefined
let connection: { host: string; port: number } | { url: string }

beforeAll(async () => {
  if (externalUrl !== undefined) {
    connection = { url: externalUrl }
    return
  }
  fake = new FakeNats()
  connection = { host: "127.0.0.1", port: await fake.listen() }
})

afterAll(async () => {
  await fake?.close()
})

describe("client", () => {
  it("publishes and receives across two connections", async () => {
    const publisher = new NatsClient(connection)
    const subscriber = new NatsClient(connection)
    const received: string[] = []

    await subscriber.subscribe("greet", (payload) => {
      received.push(payload.toString("utf8"))
    })

    // Small settle so a real server has registered the interest before the publish.
    await new Promise((resolve) => setTimeout(resolve, 50))
    await publisher.publish("greet", "hello world")

    await vi.waitFor(() => {
      expect(received).toEqual(["hello world"])
    })

    await publisher.close()
    await subscriber.close()
  })

  it("handles binary payloads containing CRLF", async () => {
    const client = new NatsClient(connection)
    const received: Buffer[] = []

    await client.subscribe("bin", (payload) => {
      received.push(Buffer.from(payload))
    })
    await new Promise((resolve) => setTimeout(resolve, 50))

    const tricky = Buffer.from("line1\r\nline2\r\n\r\nend")
    await client.publish("bin", tricky)

    await vi.waitFor(() => {
      expect(received[0]?.equals(tricky)).toBe(true)
    })

    await client.close()
  })

  it("rejects invalid subjects to prevent protocol/CRLF injection", async () => {
    const client = new NatsClient(connection)
    await expect(client.publish("", "hi")).rejects.toThrow(/Invalid NATS subject/)
    await expect(client.publish("a b", "hi")).rejects.toThrow(/Invalid NATS subject/)
    await expect(client.publish("a\r\nPUB evil 1\r\nx", "hi")).rejects.toThrow(
      /Invalid NATS subject/,
    )
    await expect(client.subscribe("a\nb", () => undefined)).rejects.toThrow(/Invalid NATS subject/)
    await client.close()
  })

  it("consumes HMSG frames cleanly and handles -ERR frames", async () => {
    const server = createServer((socket) => {
      socket.write('INFO {"server_id":"hmsg","headers":true}\r\n')
      let buf = ""
      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8")
        if (buf.includes("SUB ")) {
          buf = ""
          const headers = "NATS/1.0\r\nX-Test: 1\r\n\r\n"
          const body = "payload"
          const total = Buffer.byteLength(headers) + Buffer.byteLength(body)
          socket.write(
            `HMSG test 1 ${Buffer.byteLength(headers)} ${total}\r\n${headers}${body}\r\n`,
          )
          socket.write("MSG test 1 5\r\nafter\r\n")
          socket.write("-ERR 'Permissions Violation'\r\n")
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const addr = server.address()
    const port = typeof addr === "object" && addr !== null ? addr.port : 0

    const received: string[] = []
    const errors: string[] = []
    const client = new NatsClient({
      host: "127.0.0.1",
      port,
      echo: false,
      maxReconnectAttempts: 0,
      onError: (err) => errors.push(err.message),
    })

    await client.subscribe("test", (payload) => {
      received.push(payload.toString("utf8"))
    })

    await vi.waitFor(() => {
      expect(received).toEqual(["payload", "after"])
      expect(errors.length).toBe(1)
    })

    await client.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it("rejects connect() when server responds with -ERR before INFO", async () => {
    const errServer = createServer((socket) => {
      socket.write("-ERR 'Authorization Violation'\r\n")
    })
    await new Promise<void>((resolve) => errServer.listen(0, "127.0.0.1", resolve))
    const addr = errServer.address()
    const port = typeof addr === "object" && addr !== null ? addr.port : 0

    const client = new NatsClient({ host: "127.0.0.1", port, maxReconnectAttempts: 0 })
    await expect(client.connect()).rejects.toThrow(/Authorization Violation/)
    expect(client.connected).toBe(false)

    await client.close()
    await new Promise<void>((resolve) => errServer.close(() => resolve()))
  })
})

describe("event bridge", () => {
  const UserCreated = event("NatsUserCreated", { userId: uuid(), email: string() })
  const VALID = { userId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", email: "a@example.com" }

  it("fans an event to another instance exactly once, never back to itself", async () => {
    const busA = new EventBus()
    const busB = new EventBus()
    busB.registerDefinition(UserCreated)

    const seenA: string[] = []
    const seenB: string[] = []
    busA.subscribe({
      eventName: UserCreated.eventName,
      handlerName: "a",
      dispatch: async (instance) => {
        seenA.push(instance.id)
      },
    })
    busB.subscribe({
      eventName: UserCreated.eventName,
      handlerName: "b",
      dispatch: async (instance) => {
        seenB.push(instance.id)
      },
    })
    await busA.start()
    await busB.start()

    const subject = `bridge.${Date.now()}`
    const bridgeA = new NatsEventBridge(busA, { ...connection, subject })
    const bridgeB = new NatsEventBridge(busB, { ...connection, subject })
    await bridgeA.start()
    await bridgeB.start()
    await new Promise((resolve) => setTimeout(resolve, 50))

    const instance = UserCreated(VALID)
    await busA.emit(instance)

    await vi.waitFor(() => {
      expect(seenB).toEqual([instance.id])
    })
    expect(seenA).toEqual([instance.id])

    await bridgeA.stop()
    await bridgeB.stop()
  })

  it("ignores schema-invalid remote messages, guards double start, and preserves injected client on stop", async () => {
    const shared = new NatsClient(connection)
    const bus = new EventBus()
    bus.registerDefinition(UserCreated)
    await bus.start()

    const subject = `bridge.guard.${Date.now()}`
    const bridge = new NatsEventBridge(bus, { subject }, shared)
    await bridge.start()
    await bridge.start() // idempotent

    await shared.publish(
      subject,
      JSON.stringify({
        origin: "other",
        event: {
          name: UserCreated.eventName,
          id: "e1",
          occurredAt: new Date().toISOString(),
          payload: { invalid: true },
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 40))

    await bridge.stop()
    expect(shared.connected).toBe(true)
    await shared.close()
  })
})
