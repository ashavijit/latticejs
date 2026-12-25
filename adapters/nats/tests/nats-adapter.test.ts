import { createServer, type Server, type Socket } from "node:net"
import {
  JetStreamClient,
  JetStreamEventBridge,
  NatsClient,
  NatsEventBridge,
} from "@latticejs/adapter-nats"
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

describe("JetStream client and bridge", () => {
  it("creates streams, publishes with PubAck, pulls with +ACK, and fans events across bridges", async () => {
    const streams = new Map<
      string,
      { subjects: string[]; messages: { seq: number; subject: string; payload: Buffer }[] }
    >()
    const consumers = new Map<string, { stream: string; cursor: number; acked: number[] }>()
    const subs = new Map<Socket, Map<number, string>>()

    const fanOut = (subject: string, payload: Buffer, replyTo?: string): void => {
      for (const [sock, map] of subs) {
        for (const [sid, sub] of map) {
          if (sub !== subject) continue
          const head =
            replyTo === undefined
              ? `MSG ${subject} ${sid} ${payload.byteLength}\r\n`
              : `MSG ${subject} ${sid} ${replyTo} ${payload.byteLength}\r\n`
          sock.write(Buffer.concat([Buffer.from(head), payload, Buffer.from("\r\n")]))
        }
      }
    }

    const server = createServer((socket) => {
      subs.set(socket, new Map())
      socket.write('INFO {"server_id":"fake-js","version":"2.10.0","jetstream":true}\r\n')
      let buf = Buffer.alloc(0)
      let pending: { subject: string; replyTo?: string; size: number } | undefined

      socket.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk])
        for (;;) {
          if (pending !== undefined) {
            if (buf.byteLength < pending.size + 2) return
            const payload = Buffer.from(buf.subarray(0, pending.size))
            buf = Buffer.from(buf.subarray(pending.size + 2))
            const current = pending
            pending = undefined

            if (current.subject.startsWith("$JS.API.STREAM.CREATE.")) {
              const name = current.subject.slice("$JS.API.STREAM.CREATE.".length)
              const body = JSON.parse(payload.toString("utf8")) as { subjects: string[] }
              if (!streams.has(name)) {
                streams.set(name, { subjects: body.subjects, messages: [] })
              }
              if (current.replyTo !== undefined) {
                fanOut(current.replyTo, Buffer.from(JSON.stringify({ config: { name } })))
              }
            } else if (current.subject.startsWith("$JS.API.CONSUMER.DURABLE.CREATE.")) {
              const rest = current.subject.slice("$JS.API.CONSUMER.DURABLE.CREATE.".length)
              const [streamName = "", durable = ""] = rest.split(".")
              const key = `${streamName}:${durable}`
              if (!consumers.has(key)) {
                consumers.set(key, { stream: streamName, cursor: 0, acked: [] })
              }
              if (current.replyTo !== undefined) {
                fanOut(current.replyTo, Buffer.from(JSON.stringify({ name: durable })))
              }
            } else if (current.subject.startsWith("$JS.API.CONSUMER.MSG.NEXT.")) {
              const rest = current.subject.slice("$JS.API.CONSUMER.MSG.NEXT.".length)
              const [streamName = "", durable = ""] = rest.split(".")
              const stream = streams.get(streamName)
              const consumer = consumers.get(`${streamName}:${durable}`)
              if (stream !== undefined && consumer !== undefined && current.replyTo !== undefined) {
                while (consumer.cursor < stream.messages.length) {
                  const msg = stream.messages[consumer.cursor] as {
                    seq: number
                    subject: string
                    payload: Buffer
                  }
                  consumer.cursor += 1
                  fanOut(
                    current.replyTo,
                    msg.payload,
                    `$JS.ACK.${streamName}.${durable}.1.${msg.seq}`,
                  )
                }
              }
            } else if (current.subject.startsWith("$JS.ACK.")) {
              const parts = current.subject.split(".")
              const streamName = parts[2] ?? ""
              const durable = parts[3] ?? ""
              const seq = Number(parts[5] ?? 0)
              if (payload.toString("utf8") === "+ACK") {
                consumers.get(`${streamName}:${durable}`)?.acked.push(seq)
              }
            } else {
              for (const [streamName, stream] of streams) {
                if (stream.subjects.includes(current.subject)) {
                  const seq = stream.messages.length + 1
                  stream.messages.push({ seq, subject: current.subject, payload })
                  if (current.replyTo !== undefined) {
                    fanOut(
                      current.replyTo,
                      Buffer.from(JSON.stringify({ stream: streamName, seq })),
                    )
                  }
                }
              }
              fanOut(current.subject, payload, current.replyTo)
            }
            continue
          }

          const idx = buf.indexOf("\r\n")
          if (idx === -1) return
          const line = buf.toString("utf8", 0, idx)
          buf = Buffer.from(buf.subarray(idx + 2))
          if (line.startsWith("PUB ")) {
            const parts = line.split(" ")
            pending =
              parts.length === 4
                ? { subject: parts[1] ?? "", replyTo: parts[2] ?? "", size: Number(parts[3]) }
                : { subject: parts[1] ?? "", size: Number(parts[2]) }
          } else if (line.startsWith("SUB ")) {
            const [, subject = "", sid = "0"] = line.split(" ")
            subs.get(socket)?.set(Number(sid), subject)
          } else if (line === "PING") {
            socket.write("PONG\r\n")
          }
        }
      })
      socket.on("close", () => subs.delete(socket))
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const port = (server.address() as { port: number }).port

    try {
      const js = new JetStreamClient({ host: "127.0.0.1", port })
      await js.ensureStream({ name: "ORDERS", subjects: ["orders.created"] })
      await js.ensureConsumer({ stream: "ORDERS", durable: "billing" })
      const ack = await js.publish("orders.created", "hello-js")
      expect(ack).toEqual({ stream: "ORDERS", seq: 1 })
      const pulled = await js.pull("ORDERS", "billing", { batch: 5, expiresMs: 25 })
      expect(pulled).toHaveLength(1)
      expect(pulled[0]?.payload.toString("utf8")).toBe("hello-js")
      await pulled[0]?.ack()
      await vi.waitFor(() => {
        expect(consumers.get("ORDERS:billing")?.acked).toEqual([1])
      })
      await js.close()

      // Bridge test: busB starts AFTER busA emits and still receives durable replay
      const OrderCreated = event("JsOrderCreated", { id: uuid(), note: string() })
      const busA = new EventBus()
      const busB = new EventBus()
      busB.registerDefinition(OrderCreated)
      const receivedB: string[] = []
      busB.subscribe({
        eventName: OrderCreated.eventName,
        handlerName: "b",
        dispatch: async (inst) => {
          receivedB.push(inst.id)
        },
      })
      await busA.start()
      await busB.start()

      const bridgeA = new JetStreamEventBridge(busA, {
        host: "127.0.0.1",
        port,
        stream: "EVENTS",
        subject: "events.all",
        durable: "svc-a",
      })
      const bridgeB = new JetStreamEventBridge(busB, {
        host: "127.0.0.1",
        port,
        stream: "EVENTS",
        subject: "events.all",
        durable: "svc-b",
      })
      await bridgeA.start()
      const evt = OrderCreated({ id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", note: "durable" })
      await busA.emit(evt)

      await bridgeB.start()
      await vi.waitFor(() => {
        expect(receivedB).toEqual([evt.id])
      })

      await bridgeA.stop()
      await bridgeB.stop()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
