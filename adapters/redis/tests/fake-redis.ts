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
  readonly #setExpiry = new Map<string, number>()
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
          if (this.#sets.delete(key)) {
            this.#setExpiry.delete(key)
            removed += 1
          }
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

      case "PTTL": {
        const key = args[0] ?? ""
        const setExp = this.#setExpiry.get(key)
        if (setExp !== undefined) return integer(Math.max(0, setExp - now))
        if (this.#sets.has(key)) return integer(-1)
        const entry = this.#strings.get(key)
        if (entry === undefined) return integer(-2)
        if (entry.expiresAt === undefined) return integer(-1)
        return integer(Math.max(0, entry.expiresAt - now))
      }

      case "PEXPIRE": {
        const [key = "", ms = "0"] = args
        const expiresAt = now + Number(ms)
        if (this.#sets.has(key)) {
          this.#setExpiry.set(key, expiresAt)
          return integer(1)
        }
        const entry = this.#strings.get(key)
        if (entry !== undefined) {
          entry.expiresAt = expiresAt
          return integer(1)
        }
        return integer(0)
      }

      case "SCAN": {
        const pattern = args[args.indexOf("MATCH") + 1] ?? "*"
        const regex = globToRegExp(pattern)
        const keys = [...this.#strings.keys(), ...this.#sets.keys()].filter((key) =>
          regex.test(key),
        )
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

      case "UNSUBSCRIBE": {
        const channel = args[0] ?? ""
        const sockets = this.#subscribers.get(channel)
        sockets?.delete(socket)
        if (sockets !== undefined && sockets.size === 0) {
          this.#subscribers.delete(channel)
        }
        return array([bulk("unsubscribe"), bulk(channel), integer(sockets?.size ?? 0)])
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
      this.#setExpiry.delete(key)
      return integer(removed)
    }

    if (script.includes("SADD")) {
      // The cache's atomic tag-add with monotonic TTL script.
      const member = scriptArgs[0] ?? ""
      const ttl = Number(scriptArgs[1] ?? 0)
      const set = this.#sets.get(key) ?? new Set()
      set.add(member)
      this.#sets.set(key, set)
      if (ttl > 0) {
        const currentExp = this.#setExpiry.get(key)
        const currentTtl = currentExp === undefined ? -1 : currentExp - now
        if (currentTtl < ttl) {
          this.#setExpiry.set(key, now + ttl)
        }
      } else {
        this.#setExpiry.delete(key)
      }
      return integer(1)
    }

    if (script.includes("INCRBY")) {
      // The fixed-window script (atomic check + INCRBY).
      const windowMs = Number(scriptArgs[0] ?? 0)
      const limit = Number(scriptArgs[1] ?? 0)
      const cost = Number(scriptArgs[2] ?? 1)
      const entry = this.#strings.get(key)
      const live = entry !== undefined && (entry.expiresAt === undefined || entry.expiresAt > now)
      const current = live ? Number(entry.value) : 0
      let ttl = live && entry.expiresAt !== undefined ? entry.expiresAt - now : -1
      if (current > 0 && ttl < 0) {
        if (entry !== undefined) entry.expiresAt = now + windowMs
        ttl = windowMs
      }
      if (current + cost > limit) {
        if (ttl < 0) ttl = windowMs
        return array([integer(0), integer(current), integer(Math.max(0, ttl))])
      }
      const next = current + cost
      const expiresAt =
        next === cost || ttl < 0 ? now + windowMs : (entry?.expiresAt ?? now + windowMs)
      this.#strings.set(key, { value: String(next), expiresAt })
      return array([integer(1), integer(next), integer(Math.max(0, expiresAt - now))])
    }

    if (script.includes("INCR")) {
      // Legacy 1-arg INCR script (used by SHA/NOSCRIPT test).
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
    const cost = Number(scriptArgs[3] ?? 1)
    const hash = this.#hashes.get(key) ?? new Map()
    const tokens = Number(hash.get("t") ?? limit)
    const updated = Number(hash.get("u") ?? at)
    const elapsed = Math.max(0, at - updated)
    let refilled = Math.min(limit, tokens + (elapsed * limit) / windowMs)
    let allowed = 0
    if (refilled >= cost) {
      allowed = 1
      refilled -= cost
    }
    const nextUpdated = Math.max(updated, at)
    hash.set("t", String(refilled))
    hash.set("u", String(nextUpdated))
    this.#hashes.set(key, hash)
    const deficit = Math.max(0, cost - refilled)
    const waitMs = Math.ceil((deficit * windowMs) / limit)
    return array([integer(allowed), integer(Math.floor(refilled)), integer(waitMs)])
  }
}

function globToRegExp(pattern: string): RegExp {
  let out = "^"
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index]
    if (ch === "\\" && index + 1 < pattern.length) {
      index += 1
      out += `\\${pattern[index]}`
    } else if (ch === "*") {
      out += ".*"
    } else if (ch === "?") {
      out += "."
    } else if (ch !== undefined && /[.+^${}()|[\]\\]/.test(ch)) {
      out += `\\${ch}`
    } else if (ch !== undefined) {
      out += ch
    }
  }
  out += "$"
  return new RegExp(out)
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
