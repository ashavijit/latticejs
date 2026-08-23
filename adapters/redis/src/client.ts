import { connect, type Socket } from "node:net"
import { asString, encodeCommand, RespDecoder, RespError, type RespValue } from "./resp.js"

export interface RedisClientOptions {
  host?: string
  port?: number
  /** Full URL, overriding host/port: `redis://[:password@]host:port[/db]`. */
  url?: string
  password?: string
  database?: number
  /** Per-command timeout in milliseconds. */
  commandTimeoutMs?: number
  connectTimeoutMs?: number
  /** Reconnection backoff cap. Reconnection starts at 50ms and doubles. */
  maxReconnectDelayMs?: number
  /** Give up reconnecting after this many consecutive failures. `Infinity` by default. */
  maxReconnectAttempts?: number
}

interface Pending {
  resolve(value: RespValue): void
  reject(error: Error): void
  timer: NodeJS.Timeout | undefined
}

/**
 * A minimal Redis client: pipelined commands over one connection, a second connection for
 * subscriptions, automatic reconnection with backoff.
 *
 * Deliberately not a general-purpose client. Commands issued while disconnected fail fast
 * instead of queueing without bound — for a cache and a rate limiter, a quick failure that
 * falls through to the source is strictly better than requests parked against a dead socket.
 */
export class RedisClient {
  readonly #options: Required<Pick<RedisClientOptions, "host" | "port">> & RedisClientOptions
  #socket: Socket | undefined
  #decoder = new RespDecoder()
  #pending: Pending[] = []
  #connecting: Promise<void> | undefined
  #closed = false
  #reconnectAttempts = 0
  #subscriber: RedisClient | undefined
  #subscriptions: Map<string, Set<(message: string, channel: string) => void>> = new Map()

  constructor(options: RedisClientOptions = {}) {
    const fromUrl = options.url === undefined ? {} : parseRedisUrl(options.url)
    this.#options = {
      host: "127.0.0.1",
      port: 6379,
      ...options,
      ...fromUrl,
    }
  }

  /** Establishes the connection, authenticating and selecting the database. */
  async connect(): Promise<void> {
    if (this.#socket !== undefined) return
    this.#connecting ??= this.#establish()
    try {
      await this.#connecting
    } finally {
      this.#connecting = undefined
    }
  }

  /** Sends one command. Connects lazily on first use. */
  async command(...parts: readonly (string | number | Buffer)[]): Promise<RespValue> {
    if (this.#closed) throw new Error("Redis client is closed.")
    if (this.#socket === undefined) await this.connect()

    const socket = this.#socket
    if (socket === undefined) throw new Error("Redis connection is not available.")

    return new Promise<RespValue>((resolve, reject) => {
      const timeoutMs = this.#options.commandTimeoutMs ?? 5_000
      const entry: Pending = {
        resolve,
        reject,
        timer: setTimeout(() => {
          reject(new Error(`Redis command timed out after ${timeoutMs}ms: ${String(parts[0])}`))
        }, timeoutMs),
      }
      entry.timer?.unref?.()

      this.#pending.push(entry)
      socket.write(encodeCommand(parts))
    })
  }

  /** Sends several commands in one write and awaits every reply, in order. */
  async pipeline(
    commands: readonly (readonly (string | number | Buffer)[])[],
  ): Promise<RespValue[]> {
    return Promise.all(commands.map((parts) => this.command(...parts)))
  }

  /**
   * Subscribes to a channel on a dedicated connection.
   *
   * Redis dedicates a connection in subscribe mode to push frames, so ordinary commands and
   * subscriptions cannot share a socket.
   */
  async subscribe(
    channel: string,
    listener: (message: string, channel: string) => void,
  ): Promise<void> {
    if (this.#subscriber === undefined) {
      this.#subscriber = new RedisClient({ ...this.#options })
      this.#subscriber.#onPush = (frame) => this.#dispatchPush(frame)
      // Shared registry: the subscriber's reconnect handler re-issues SUBSCRIBE from this
      // map — with its own (empty) map it would silently come back subscribed to nothing.
      this.#subscriber.#subscriptions = this.#subscriptions
      await this.#subscriber.connect()
    }

    const listeners = this.#subscriptions.get(channel) ?? new Set()
    listeners.add(listener)
    this.#subscriptions.set(channel, listeners)

    await this.#subscriber.command("SUBSCRIBE", channel)
  }

  /** True once a PING round-trips. */
  async ping(): Promise<boolean> {
    try {
      return asString(await this.command("PING")) === "PONG"
    } catch {
      return false
    }
  }

  /** Closes both connections. Pending commands are rejected. */
  async close(): Promise<void> {
    this.#closed = true
    await this.#subscriber?.close()
    this.#socket?.destroy()
    this.#socket = undefined
    this.#failPending(new Error("Redis client closed."))
  }

  #onPush: ((frame: RespValue[]) => void) | undefined

  async #establish(): Promise<void> {
    if (this.#closed) throw new Error("Redis client is closed.")

    await new Promise<void>((resolve, reject) => {
      const socket = connect({ host: this.#options.host, port: this.#options.port })
      const connectTimer = setTimeout(() => {
        socket.destroy()
        reject(
          new Error(`Redis connection to ${this.#options.host}:${this.#options.port} timed out.`),
        )
      }, this.#options.connectTimeoutMs ?? 3_000)
      connectTimer.unref?.()

      socket.once("connect", () => {
        clearTimeout(connectTimer)
        socket.setNoDelay(true)
        this.#socket = socket
        this.#decoder = new RespDecoder()
        this.#reconnectAttempts = 0
        resolve()
      })

      socket.once("error", (error) => {
        clearTimeout(connectTimer)
        reject(error)
      })

      socket.on("data", (chunk) => this.#onData(chunk))
      socket.on("close", () => this.#onClose())
    })

    if (this.#options.password !== undefined) {
      const reply = await this.command("AUTH", this.#options.password)
      if (reply instanceof RespError) throw reply
    }
    if (this.#options.database !== undefined && this.#options.database !== 0) {
      await this.command("SELECT", this.#options.database)
    }
  }

  #onData(chunk: Buffer): void {
    for (const reply of this.#decoder.push(chunk)) {
      // A push frame on a subscribed connection: ["message", channel, payload].
      if (
        Array.isArray(reply) &&
        typeof asString(reply[0] ?? null) === "string" &&
        asString(reply[0] ?? null) === "message" &&
        this.#onPush !== undefined
      ) {
        this.#onPush(reply)
        continue
      }

      const entry = this.#pending.shift()
      if (entry === undefined) continue
      if (entry.timer !== undefined) clearTimeout(entry.timer)

      if (reply instanceof RespError) entry.reject(reply)
      else entry.resolve(reply)
    }
  }

  #onClose(): void {
    this.#socket = undefined
    this.#failPending(new Error("Redis connection closed."))
    if (this.#closed) return

    this.#reconnectAttempts += 1
    const attempts = this.#reconnectAttempts
    if (attempts > (this.#options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY)) return

    const delay = Math.min(this.#options.maxReconnectDelayMs ?? 2_000, 50 * 2 ** (attempts - 1))
    const timer = setTimeout(() => {
      void this.connect()
        .then(async () => {
          // Re-establish subscribe mode after the connection came back.
          if (this.#onPush !== undefined) {
            for (const channel of this.#resubscribeChannels()) {
              await this.command("SUBSCRIBE", channel)
            }
          }
        })
        .catch(() => undefined)
    }, delay)
    timer.unref?.()
  }

  #resubscribeChannels(): readonly string[] {
    return [...this.#subscriptions.keys()]
  }

  #dispatchPush(frame: RespValue[]): void {
    const channel = asString(frame[1] ?? null)
    const message = asString(frame[2] ?? null)
    if (channel === null || message === null) return

    for (const listener of this.#subscriptions.get(channel) ?? []) {
      try {
        listener(message, channel)
      } catch {
        // A listener's failure is the listener's problem, not the socket loop's.
      }
    }
  }

  #failPending(error: Error): void {
    const pending = this.#pending.splice(0)
    for (const entry of pending) {
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      entry.reject(error)
    }
  }
}

function parseRedisUrl(url: string): Partial<RedisClientOptions> {
  const parsed = new URL(url)
  const database = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : undefined
  return {
    host: parsed.hostname === "" ? "127.0.0.1" : parsed.hostname,
    port: parsed.port === "" ? 6379 : Number(parsed.port),
    ...(parsed.password === "" ? {} : { password: decodeURIComponent(parsed.password) }),
    ...(database === undefined || Number.isNaN(database) ? {} : { database }),
  }
}
