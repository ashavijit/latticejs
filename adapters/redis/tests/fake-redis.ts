import { createHash } from "node:crypto"
import { createServer, type Server, type Socket } from "node:net"
import { asNumber, asString, RespDecoder, type RespValue } from "@latticejs/adapter-redis"

/**
 * A miniature Redis speaking real RESP over real sockets, implementing exactly the commands
 * the adapter issues.
 *
 * This is not a Redis emulator: EVAL does not interpret Lua — it recognises the adapter's
 * two known scripts and executes their semantics in JavaScript. The point is to exercise the
 * client's protocol handling, pipelining and pub/sub end-to-end; the same test suite runs
 * against genuine Redis whenever `REDIS_URL` is set (as it is in CI).
 */
export class FakeRedis {
  readonly #strings = new Map<string, { value: string; expiresAt: number | undefined }>()
  readonly #sets = new Map<string, Set<string>>()
  readonly #hashes = new Map<string, Map<string, string>>()
  readonly #subscribers = new Map<string, Set<Socket>>()
  readonly #scripts = new Map<string, string>()
  #server: Server | undefined
  port = 0

  async listen(): Promise<number> {
    this.#server = createServer((socket) => this.#serve(socket))
    await new Promise<void>((resolve) => {
      this.#server?.listen(0, "127.0.0.1", resolve)
    })
    const address = this.#server?.address()
    this.port = typeof address === "object" && address !== null ? address.port : 0
    return this.port
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server?.close(() => resolve())
    })
  }

  #serve(socket: Socket): void {
    const decoder = new RespDecoder()

    socket.on("data", (chunk) => {
      for (const frame of decoder.push(chunk)) {
        if (!Array.isArray(frame)) continue
        const parts = frame.map((part) => asString(part) ?? "")
        const reply = this.#execute(parts, socket)
        if (reply !== undefined) socket.write(reply)
      }
    })

    socket.on("close", () => {
      for (const sockets of this.#subscribers.values()) sockets.delete(socket)
    })

    socket.on("error", () => undefined)
  }

  #execute(parts: string[], socket: Socket): Buffer | undefined {
    const [command = "", ...args] = parts
    const now = Date.now()

    switch (command.toUpperCase()) {
      case "PING":
        return simple("PONG")

      case "SET": {
        const [key = "", value = "", px, ms] = args
        const expiresAt = px?.toUpperCase() === "PX" ? now + Number(ms) : undefined
        this.#strings.set(key, { value, expiresAt })
        return simple("OK")
      }

      case "GET": {
        const entry = this.#strings.get(args[0] ?? "")
        if (entry === undefined) return bulk(null)
        if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
          this.#strings.delete(args[0] ?? "")
          return bulk(null)
        }
        return bulk(entry.value)
      }

      case "DEL": {
        let removed = 0
        for (const key of args) {
          if (this.#strings.delete(key)) removed += 1
          if (this.#sets.delete(key)) removed += 1
          if (this.#hashes.delete(key)) removed += 1
        }
        return integer(removed)
      }

      case "SADD": {
        const [key = "", ...members] = args
        const set = this.#sets.get(key) ?? new Set()
        let added = 0
        for (const member of members) {
          if (!set.has(member)) {
            set.add(member)
            added += 1
          }
        }
        this.#sets.set(key, set)
        return integer(added)
      }

      case "SMEMBERS":
        return array([...(this.#sets.get(args[0] ?? "") ?? [])].map((member) => bulk(member)))

      case "PEXPIRE":
        return integer(1)

      case "SCAN": {
        const pattern = args[args.indexOf("MATCH") + 1] ?? "*"
        const regex = new RegExp(
          `^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
        )
        const keys = [...this.#strings.keys()].filter((key) => regex.test(key))
        return array([bulk("0"), array(keys.map((key) => bulk(key)))])
      }

      case "EVAL": {
        const [script = ""] = args
        this.#scripts.set(sha1(script), script)
        return this.#evaluateScript(args, now)
      }

      case "EVALSHA": {
        const script = this.#scripts.get(args[0] ?? "")
        if (script === undefined) return error("NOSCRIPT No matching script.")
        return this.#evaluateScript([script, ...args.slice(1)], now)
      }

      case "HANG":
        // Test-only: never reply, so the client's timeout/teardown path can be exercised.
        return undefined

      case "SUBSCRIBE": {
        const channel = args[0] ?? ""
        const sockets = this.#subscribers.get(channel) ?? new Set()
        sockets.add(socket)
        this.#subscribers.set(channel, sockets)
        return array([bulk("subscribe"), bulk(channel), integer(sockets.size)])
      }

      case "PUBLISH": {
        const [channel = "", message = ""] = args
        const sockets = this.#subscribers.get(channel) ?? new Set()
        const frame = array([bulk("message"), bulk(channel), bulk(message)])
        for (const subscriber of sockets) subscriber.write(frame)
        return integer(sockets.size)
      }

      case "AUTH":
      case "SELECT":
        return simple("OK")

      default:
        return error(`ERR unknown command '${command}'`)
    }
  }

  #evaluateScript(args: string[], now: number): Buffer {
    const [script = "", , key = "", ...scriptArgs] = args

    if (script.includes("SMEMBERS")) {
      // The cache's atomic tag-invalidation script.
      const members = this.#sets.get(key) ?? new Set()
      let removed = 0
      for (const member of members) {
        if (this.#strings.delete(member)) removed += 1
      }
      this.#sets.delete(key)
      return integer(removed)
    }

    if (script.includes("INCR")) {
      // The fixed-window script.
      const windowMs = Number(scriptArgs[0] ?? 0)
      const entry = this.#strings.get(key)
      const live = entry !== undefined && (entry.expiresAt === undefined || entry.expiresAt > now)
      const count = live ? Number(entry.value) + 1 : 1
      const expiresAt = live ? (entry.expiresAt ?? now + windowMs) : now + windowMs
      this.#strings.set(key, { value: String(count), expiresAt })
      return array([integer(count), integer(Math.max(0, expiresAt - now))])
    }

    // The token-bucket script.
    const limit = Number(scriptArgs[0] ?? 0)
    const windowMs = Number(scriptArgs[1] ?? 1)
    const at = Number(scriptArgs[2] ?? now)
    const hash = this.#hashes.get(key) ?? new Map()
    const tokens = Number(hash.get("t") ?? limit)
    const updated = Number(hash.get("u") ?? at)
    let refilled = Math.min(limit, tokens + ((at - updated) * limit) / windowMs)
    let allowed = 0
    if (refilled >= 1) {
      allowed = 1
      refilled -= 1
    }
    hash.set("t", String(refilled))
    hash.set("u", String(at))
    this.#hashes.set(key, hash)
    return array([integer(allowed), integer(Math.floor(refilled))])
  }
}

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex")
}

function simple(text: string): Buffer {
  return Buffer.from(`+${text}\r\n`)
}

function error(text: string): Buffer {
  return Buffer.from(`-${text}\r\n`)
}

function integer(value: number): Buffer {
  return Buffer.from(`:${Math.trunc(value)}\r\n`)
}

function bulk(text: string | null): Buffer {
  if (text === null) return Buffer.from("$-1\r\n")
  const raw = Buffer.from(text)
  return Buffer.concat([Buffer.from(`$${raw.byteLength}\r\n`), raw, Buffer.from("\r\n")])
}

function array(items: readonly Buffer[]): Buffer {
  return Buffer.concat([Buffer.from(`*${items.length}\r\n`), ...items])
}

export { asNumber, type RespValue }
