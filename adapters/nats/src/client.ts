import { connect as connectTcp, isIP, type Socket } from "node:net"
import { type ConnectionOptions, connect as connectTls } from "node:tls"

export interface NatsClientOptions {
  host?: string
  port?: number
  /** `nats://[user:pass@]host:port` or `nats://token@host:port`, overriding host/port. */
  url?: string
  user?: string
  password?: string
  /** Token auth, mutually exclusive with user/password. */
  token?: string
  tls?: boolean | ConnectionOptions
  name?: string
  /** When `false`, the server will not echo messages published on this connection back to it. */
  echo?: boolean
  connectTimeoutMs?: number
  maxReconnectDelayMs?: number
  /** Give up reconnecting after this many consecutive failures. `Infinity` by default. */
  maxReconnectAttempts?: number
  /** Optional handler invoked when the server sends a `-ERR` protocol frame. */
  onError?: (error: Error) => void
}

interface Subscription {
  readonly subject: string
  readonly sid: number
  readonly listener: (payload: Buffer, subject: string, replyTo?: string) => void
}

interface PendingPayload {
  subject: string
  sid: number
  replyTo?: string
  size: number
  headerBytes: number
}

const INVALID_SUBJECT_PATTERN = /[\s\r\n]/

function assertValidSubject(subject: string): void {
  if (subject.length === 0 || INVALID_SUBJECT_PATTERN.test(subject)) {
    throw new Error(
      `Invalid NATS subject "${subject}": must be non-empty and contain no whitespace or CRLF.`,
    )
  }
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
  #connectingSocket: Socket | undefined
  #buffer: Buffer = Buffer.alloc(0)
  #pendingPayload: PendingPayload | undefined
  #sid = 0
  #closed = false
  #reconnectAttempts = 0
  #reconnectTimer: NodeJS.Timeout | undefined
  #connecting: Promise<void> | undefined
  #infoReceived: ((socket: Socket) => void) | undefined
  #connectReject: ((error: Error) => void) | undefined

  constructor(options: NatsClientOptions = {}) {
    const fromUrl = options.url === undefined ? {} : parseNatsUrl(options.url)
    const mergedTls =
      typeof options.tls === "object" && options.tls !== null
        ? options.tls
        : (fromUrl.tls ?? options.tls)
    this.#options = {
      host: "127.0.0.1",
      port: 4222,
      ...options,
      ...fromUrl,
      ...(mergedTls === undefined ? {} : { tls: mergedTls }),
    }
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

  /** Publishes a payload, optionally attaching a `replyTo` subject. Connects lazily on first use. */
  async publish(subject: string, payload: Buffer | string, replyTo?: string): Promise<void> {
    assertValidSubject(subject)
    if (replyTo !== undefined) assertValidSubject(replyTo)
    if (this.#socket === undefined) await this.connect()
    const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8")
    const header =
      replyTo === undefined
        ? `PUB ${subject} ${raw.byteLength}\r\n`
        : `PUB ${subject} ${replyTo} ${raw.byteLength}\r\n`

    this.#write(Buffer.concat([Buffer.from(header), raw, Buffer.from("\r\n")]))
  }

  /** Sends a request with an ephemeral inbox `replyTo` and awaits the first reply. */
  async request(
    subject: string,
    payload: Buffer | string,
    timeoutMs = 3_000,
  ): Promise<{ payload: Buffer; subject: string; replyTo?: string }> {
    const inbox = `_INBOX.${crypto.randomUUID().replace(/-/g, "")}`
    let sid = 0
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`NATS request to "${subject}" timed out after ${timeoutMs}ms.`))
        }, timeoutMs)
        timer.unref?.()

        void this.subscribe(inbox, (data, replySubject, replyTo) => {
          clearTimeout(timer)
          resolve({
            payload: data,
            subject: replySubject,
            ...(replyTo === undefined ? {} : { replyTo }),
          })
        })
          .then((assigned) => {
            sid = assigned
            return this.publish(subject, payload, inbox)
          })
          .catch((error: unknown) => {
            clearTimeout(timer)
            reject(error instanceof Error ? error : new Error(String(error)))
          })
      })
    } finally {
      if (sid !== 0) await this.unsubscribe(sid).catch(() => undefined)
    }
  }

  /** Subscribes; the listener fires for every message on the subject. */
  async subscribe(
    subject: string,
    listener: (payload: Buffer, subject: string, replyTo?: string) => void,
  ): Promise<number> {
    assertValidSubject(subject)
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
    if (this.#reconnectTimer !== undefined) {
      clearTimeout(this.#reconnectTimer)
      this.#reconnectTimer = undefined
    }
    this.#buffer = Buffer.alloc(0)
    this.#pendingPayload = undefined
    this.#infoReceived = undefined
    this.#connectReject = undefined
    this.#connectingSocket?.destroy()
    this.#connectingSocket = undefined
    this.#socket?.destroy()
    this.#socket = undefined
  }

  get connected(): boolean {
    return this.#socket !== undefined
  }

  async #establish(): Promise<void> {
    if (this.#closed) throw new Error("NATS client is closed.")

    this.#buffer = Buffer.alloc(0)
    this.#pendingPayload = undefined

    await new Promise<void>((resolve, reject) => {
      const tls = this.#options.tls
      const socket =
        tls === undefined || tls === false
          ? connectTcp({ host: this.#options.host, port: this.#options.port })
          : connectTls({
              host: this.#options.host,
              port: this.#options.port,
              ...(isIP(this.#options.host) === 0 ? { servername: this.#options.host } : {}),
              ...(tls === true ? {} : tls),
            })

      this.#connectingSocket = socket
      let settled = false

      const fail = (error: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.#infoReceived = undefined
        this.#connectReject = undefined
        if (this.#connectingSocket === socket) this.#connectingSocket = undefined
        socket.destroy()
        reject(error)
      }

      const timer = setTimeout(() => {
        fail(new Error(`NATS connection to ${this.#options.host}:${this.#options.port} timed out.`))
      }, this.#options.connectTimeoutMs ?? 3_000)
      timer.unref?.()

      this.#connectReject = fail

      // Ready means the server's INFO line arrived and CONNECT went out.
      this.#infoReceived = (activeSocket) => {
        if (settled || activeSocket !== socket) return
        settled = true
        clearTimeout(timer)
        this.#infoReceived = undefined
        this.#connectReject = undefined
        if (this.#connectingSocket === socket) this.#connectingSocket = undefined
        if (this.#closed) {
          socket.destroy()
          reject(new Error("NATS client is closed."))
          return
        }
        this.#socket = socket
        this.#reconnectAttempts = 0
        resolve()
      }

      const ready = tls === undefined || tls === false ? "connect" : "secureConnect"
      socket.once(ready, () => {
        socket.setNoDelay(true)
        socket.setKeepAlive(true, 30_000)
      })
      socket.on("error", (error) => {
        fail(error)
      })
      socket.on("data", (chunk) => this.#onData(chunk, socket))
      socket.on("close", () => this.#onClose(socket))
    })

    // Re-establish every subscription on this fresh connection.
    for (const subscription of this.#subscriptions.values()) {
      this.#write(Buffer.from(`SUB ${subscription.subject} ${subscription.sid}\r\n`))
    }
  }

  #onData(chunk: Buffer, socket: Socket): void {
    if (socket !== this.#socket && socket !== this.#connectingSocket) return

    this.#buffer = this.#buffer.byteLength === 0 ? chunk : Buffer.concat([this.#buffer, chunk])

    for (;;) {
      if (this.#pendingPayload !== undefined) {
        const needed = this.#pendingPayload.size + 2
        if (this.#buffer.byteLength < needed) return

        const { subject, sid, replyTo, size, headerBytes } = this.#pendingPayload
        const payload = Buffer.from(this.#buffer.subarray(headerBytes, size))
        this.#buffer =
          needed >= this.#buffer.byteLength
            ? Buffer.alloc(0)
            : Buffer.from(this.#buffer.subarray(needed))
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
      this.#buffer =
        lineEnd + 2 >= this.#buffer.byteLength
          ? Buffer.alloc(0)
          : Buffer.from(this.#buffer.subarray(lineEnd + 2))

      if (line.startsWith("MSG ")) {
        const parts = line.trim().split(/\s+/)
        if (parts.length !== 4 && parts.length !== 5) {
          this.#protocolError(socket, `Malformed NATS MSG header: ${line}`)
          return
        }
        const subject = parts[1] ?? ""
        const sid = Number(parts[2])
        const replyTo = parts.length === 5 ? parts[3] : undefined
        const size = Number(parts.length === 5 ? parts[4] : parts[3])
        if (!Number.isInteger(sid) || !Number.isInteger(size) || size < 0) {
          this.#protocolError(socket, `Invalid NATS MSG size or sid: ${line}`)
          return
        }
        this.#pendingPayload = {
          subject,
          sid,
          ...(replyTo === undefined ? {} : { replyTo }),
          size,
          headerBytes: 0,
        }
        continue
      }

      if (line.startsWith("HMSG ")) {
        const parts = line.trim().split(/\s+/)
        if (parts.length !== 5 && parts.length !== 6) {
          this.#protocolError(socket, `Malformed NATS HMSG header: ${line}`)
          return
        }
        const subject = parts[1] ?? ""
        const sid = Number(parts[2])
        const replyTo = parts.length === 6 ? parts[3] : undefined
        const headerBytes = Number(parts.length === 6 ? parts[4] : parts[3])
        const totalBytes = Number(parts.length === 6 ? parts[5] : parts[4])
        if (
          !Number.isInteger(sid) ||
          !Number.isInteger(headerBytes) ||
          !Number.isInteger(totalBytes) ||
          headerBytes < 0 ||
          totalBytes < headerBytes
        ) {
          this.#protocolError(socket, `Invalid NATS HMSG byte counts: ${line}`)
          return
        }
        this.#pendingPayload = {
          subject,
          sid,
          ...(replyTo === undefined ? {} : { replyTo }),
          size: totalBytes,
          headerBytes,
        }
        continue
      }

      if (line.startsWith("INFO ")) {
        socket.write(Buffer.from(`CONNECT ${JSON.stringify(this.#connectPayload())}\r\n`))
        this.#infoReceived?.(socket)
        continue
      }

      if (line === "PING") {
        socket.write(Buffer.from("PONG\r\n"))
        continue
      }

      if (line.startsWith("-ERR")) {
        const message = line.slice(4).trim()
        const error = new Error(`NATS server error: ${message}`)
        if (this.#connectReject !== undefined) {
          this.#connectReject(error)
          return
        }
        this.#options.onError?.(error)
      }

      // PONG, +OK: nothing to route.
    }
  }

  #protocolError(socket: Socket, message: string): void {
    const error = new Error(message)
    this.#buffer = Buffer.alloc(0)
    this.#pendingPayload = undefined
    if (this.#connectReject !== undefined) {
      this.#connectReject(error)
      return
    }
    this.#options.onError?.(error)
    socket.destroy()
  }

  #connectPayload(): Record<string, unknown> {
    return {
      verbose: false,
      pedantic: false,
      lang: "lattice",
      name: this.#options.name ?? "latticejs",
      protocol: 1,
      ...(this.#options.echo === undefined ? {} : { echo: this.#options.echo }),
      ...(this.#options.user === undefined ? {} : { user: this.#options.user }),
      ...(this.#options.password === undefined ? {} : { pass: this.#options.password }),
      ...(this.#options.token === undefined ? {} : { auth_token: this.#options.token }),
    }
  }

  #onClose(socket: Socket): void {
    if (this.#connectingSocket === socket) {
      this.#connectingSocket = undefined
      this.#buffer = Buffer.alloc(0)
      this.#pendingPayload = undefined
      this.#connectReject?.(new Error("NATS connection closed before handshake completed."))
      return
    }
    if (this.#socket !== socket) return

    this.#socket = undefined
    this.#buffer = Buffer.alloc(0)
    this.#pendingPayload = undefined
    this.#scheduleReconnect()
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#reconnectTimer !== undefined) return

    this.#reconnectAttempts += 1
    const attempts = this.#reconnectAttempts
    if (attempts > (this.#options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY)) return

    const baseDelay = Math.min(this.#options.maxReconnectDelayMs ?? 2_000, 50 * 2 ** (attempts - 1))
    const delay = Math.floor(baseDelay * (0.5 + Math.random() * 0.5))
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined
      void this.connect().catch(() => {
        this.#scheduleReconnect()
      })
    }, delay)
    this.#reconnectTimer.unref?.()
  }

  #write(buffer: Buffer): void {
    if (this.#socket === undefined) throw new Error("NATS connection is not open.")
    this.#socket.write(buffer)
  }
}

function parseNatsUrl(url: string): Partial<NatsClientOptions> {
  const parsed = new URL(url)
  const rawHost =
    parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname
  const hasUser = parsed.username !== ""
  const hasPass = parsed.password !== ""
  const auth =
    hasUser && !hasPass
      ? { token: decodeURIComponent(parsed.username) }
      : {
          ...(hasUser ? { user: decodeURIComponent(parsed.username) } : {}),
          ...(hasPass ? { password: decodeURIComponent(parsed.password) } : {}),
        }
  return {
    host: rawHost === "" ? "127.0.0.1" : rawHost,
    port: parsed.port === "" ? 4222 : Number(parsed.port),
    ...(parsed.protocol === "tls:" || parsed.protocol === "natss:" ? { tls: true } : {}),
    ...auth,
  }
}
