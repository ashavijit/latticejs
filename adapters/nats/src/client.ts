import { connect as connectTcp, type Socket } from "node:net"
import { type ConnectionOptions, connect as connectTls } from "node:tls"

export interface NatsClientOptions {
  host?: string
  port?: number
  /** `nats://[user:pass@]host:port`, overriding host/port. */
  url?: string
  user?: string
  password?: string
  /** Token auth, mutually exclusive with user/password. */
  token?: string
  tls?: boolean | ConnectionOptions
  name?: string
  connectTimeoutMs?: number
  maxReconnectDelayMs?: number
}

interface Subscription {
  readonly subject: string
  readonly sid: number
  readonly listener: (payload: Buffer, subject: string, replyTo?: string) => void
}

/**
 * A minimal core-NATS client: CONNECT/PING/PONG, PUB, SUB, MSG — the text protocol, spoken
 * directly, in the same spirit as the Redis adapter's RESP client. Core NATS only:
 * JetStream (persistence, acks) is a much larger protocol and is out of scope here, exactly
 * as Redis Cluster is for the Redis adapter.
 *
 * Reconnects with backoff and re-issues every subscription, since core NATS subscriptions
 * are connection-local. Delivery is fire-and-forget by design — pair with the Outbox when
 * events must survive an instance being down.
 */
export class NatsClient {
  readonly #options: NatsClientOptions & { host: string; port: number }
  readonly #subscriptions = new Map<number, Subscription>()
  #socket: Socket | undefined
  #buffer: Buffer = Buffer.alloc(0)
  #pendingPayload: { subject: string; sid: number; replyTo?: string; size: number } | undefined
  #sid = 0
  #closed = false
  #reconnectAttempts = 0
  #connecting: Promise<void> | undefined
  #infoReceived: (() => void) | undefined

  constructor(options: NatsClientOptions = {}) {
    const fromUrl = options.url === undefined ? {} : parseNatsUrl(options.url)
    this.#options = { host: "127.0.0.1", port: 4222, ...options, ...fromUrl }
  }

  async connect(): Promise<void> {
    if (this.#socket !== undefined) return
    this.#connecting ??= this.#establish()
    try {
      await this.#connecting
    } finally {
      this.#connecting = undefined
    }
  }

  /** Publishes a payload. Connects lazily on first use. */
  async publish(subject: string, payload: Buffer | string): Promise<void> {
    if (this.#socket === undefined) await this.connect()
    const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8")

    this.#write(
      Buffer.concat([
        Buffer.from(`PUB ${subject} ${raw.byteLength}\r\n`),
        raw,
        Buffer.from("\r\n"),
      ]),
    )
  }

  /** Subscribes; the listener fires for every message on the subject. */
  async subscribe(
    subject: string,
    listener: (payload: Buffer, subject: string, replyTo?: string) => void,
  ): Promise<number> {
    if (this.#socket === undefined) await this.connect()

    this.#sid += 1
    const sid = this.#sid
    this.#subscriptions.set(sid, { subject, sid, listener })
    this.#write(Buffer.from(`SUB ${subject} ${sid}\r\n`))
    return sid
  }

  async unsubscribe(sid: number): Promise<void> {
    if (this.#subscriptions.delete(sid) && this.#socket !== undefined) {
      this.#write(Buffer.from(`UNSUB ${sid}\r\n`))
    }
  }

  async close(): Promise<void> {
    this.#closed = true
    this.#socket?.destroy()
    this.#socket = undefined
  }

  get connected(): boolean {
    return this.#socket !== undefined
  }

  async #establish(): Promise<void> {
    if (this.#closed) throw new Error("NATS client is closed.")

    await new Promise<void>((resolve, reject) => {
      const tls = this.#options.tls
      const socket =
        tls === undefined || tls === false
          ? connectTcp({ host: this.#options.host, port: this.#options.port })
          : connectTls({
              host: this.#options.host,
              port: this.#options.port,
              servername: this.#options.host,
              ...(tls === true ? {} : tls),
            })

      const timer = setTimeout(() => {
        socket.destroy()
        reject(
          new Error(`NATS connection to ${this.#options.host}:${this.#options.port} timed out.`),
        )
      }, this.#options.connectTimeoutMs ?? 3_000)
      timer.unref?.()

      // Ready means the server's INFO line arrived and CONNECT went out.
      this.#infoReceived = () => {
        clearTimeout(timer)
        this.#infoReceived = undefined
        resolve()
      }

      const ready = tls === undefined || tls === false ? "connect" : "secureConnect"
      socket.once(ready, () => {
        socket.setNoDelay(true)
        socket.setKeepAlive(true, 30_000)
        this.#socket = socket
      })
      socket.once("error", (error) => {
        clearTimeout(timer)
        reject(error)
      })
      socket.on("data", (chunk) => this.#onData(chunk))
      socket.on("close", () => this.#onClose())
    })

    // Re-establish every subscription on this fresh connection.
    for (const subscription of this.#subscriptions.values()) {
      this.#write(Buffer.from(`SUB ${subscription.subject} ${subscription.sid}\r\n`))
    }
  }

  #onData(chunk: Buffer): void {
    this.#buffer = this.#buffer.byteLength === 0 ? chunk : Buffer.concat([this.#buffer, chunk])

    for (;;) {
      if (this.#pendingPayload !== undefined) {
        const needed = this.#pendingPayload.size + 2
        if (this.#buffer.byteLength < needed) return

        const { subject, sid, replyTo, size } = this.#pendingPayload
        const payload = this.#buffer.subarray(0, size)
        this.#buffer = this.#buffer.subarray(needed)
        this.#pendingPayload = undefined

        const subscription = this.#subscriptions.get(sid)
        try {
          subscription?.listener(payload, subject, replyTo)
        } catch {
          // A listener's failure is the listener's problem, not the socket loop's.
        }
        continue
      }

      const lineEnd = this.#buffer.indexOf("\r\n")
      if (lineEnd === -1) return
      const line = this.#buffer.toString("utf8", 0, lineEnd)
      this.#buffer = this.#buffer.subarray(lineEnd + 2)

      if (line.startsWith("MSG ")) {
        const parts = line.split(" ")
        this.#pendingPayload =
          parts.length === 5
            ? {
                subject: parts[1] as string,
                sid: Number(parts[2]),
                replyTo: parts[3] as string,
                size: Number(parts[4]),
              }
            : {
                subject: parts[1] as string,
                sid: Number(parts[2]),
                size: Number(parts[3]),
              }
        continue
      }

      if (line.startsWith("INFO ")) {
        this.#write(Buffer.from(`CONNECT ${JSON.stringify(this.#connectPayload())}\r\n`))
        this.#infoReceived?.()
        continue
      }

      if (line === "PING") {
        this.#write(Buffer.from("PONG\r\n"))
      }

      // PONG, +OK, -ERR: nothing to route.
    }
  }

  #connectPayload(): Record<string, unknown> {
    return {
      verbose: false,
      pedantic: false,
      lang: "lattice",
      name: this.#options.name ?? "latticejs",
      protocol: 0,
      ...(this.#options.user === undefined ? {} : { user: this.#options.user }),
      ...(this.#options.password === undefined ? {} : { pass: this.#options.password }),
      ...(this.#options.token === undefined ? {} : { auth_token: this.#options.token }),
    }
  }

  #onClose(): void {
    this.#socket = undefined
    if (this.#closed) return

    this.#reconnectAttempts += 1
    const delay = Math.min(
      this.#options.maxReconnectDelayMs ?? 2_000,
      50 * 2 ** (this.#reconnectAttempts - 1),
    )
    const timer = setTimeout(() => {
      void this.connect()
        .then(() => {
          this.#reconnectAttempts = 0
        })
        .catch(() => undefined)
    }, delay)
    timer.unref?.()
  }

  #write(buffer: Buffer): void {
    if (this.#socket === undefined) throw new Error("NATS connection is not open.")
    this.#socket.write(buffer)
  }
}

function parseNatsUrl(url: string): Partial<NatsClientOptions> {
  const parsed = new URL(url)
  return {
    host: parsed.hostname === "" ? "127.0.0.1" : parsed.hostname,
    port: parsed.port === "" ? 4222 : Number(parsed.port),
    ...(parsed.protocol === "tls:" || parsed.protocol === "natss:" ? { tls: true } : {}),
    ...(parsed.username === "" ? {} : { user: decodeURIComponent(parsed.username) }),
    ...(parsed.password === "" ? {} : { password: decodeURIComponent(parsed.password) }),
  }
}
