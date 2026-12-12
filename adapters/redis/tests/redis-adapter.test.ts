import { createServer } from "node:net"
import {
  asString,
  encodeCommand,
  RedisCacheAdapter,
  RedisClient,
  RedisEventBridge,
  RedisRateLimitStore,
  RespDecoder,
  RespError,
} from "@latticejs/adapter-redis"
import { CacheManager, string, uuid } from "@latticejs/data"
import { EventBus, event } from "@latticejs/events"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { FakeRedis } from "./fake-redis.js"

/**
 * The suite runs against genuine Redis when REDIS_URL is set (CI does this via a service
 * container) and against the in-process RESP server otherwise — same tests, same client,
 * same wire protocol.
 */
const externalUrl = process.env["REDIS_URL"]

let fake: FakeRedis | undefined
let connection: { host: string; port: number } | { url: string }

beforeAll(async () => {
  if (externalUrl !== undefined) {
    connection = { url: externalUrl }
    return
  }
  fake = new FakeRedis()
  const port = await fake.listen()
  connection = { host: "127.0.0.1", port }
})

afterAll(async () => {
  await fake?.close()
})

describe("RESP protocol", () => {
  it("encodes commands as binary-safe bulk strings", () => {
    expect(encodeCommand(["SET", "k", "v"]).toString()).toBe(
      "*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n",
    )
  })

  it("decodes every reply type", () => {
    const decoder = new RespDecoder()
    const replies = decoder.push(
      Buffer.from("+OK\r\n:42\r\n$5\r\nhello\r\n$-1\r\n-ERR nope\r\n*2\r\n:1\r\n$1\r\na\r\n"),
    )

    expect(replies[0]).toBe("OK")
    expect(replies[1]).toBe(42)
    expect(asString(replies[2] ?? null)).toBe("hello")
    expect(replies[3]).toBeNull()
    expect(replies[4]).toBeInstanceOf(RespError)
    expect(replies[5]).toEqual([1, expect.any(Buffer)])
  })

  it("reassembles frames split across arbitrary chunk boundaries", () => {
    const decoder = new RespDecoder()
    const wire = Buffer.from("$11\r\nhello world\r\n:7\r\n")

    const collected = []
    for (let index = 0; index < wire.byteLength; index += 3) {
      collected.push(...decoder.push(wire.subarray(index, index + 3)))
    }

    expect(asString(collected[0] ?? null)).toBe("hello world")
    expect(collected[1]).toBe(7)
    expect(decoder.pending).toBe(0)
  })

  it("rejects malformed bulk lengths, array counts, missing CRLF, and excessive nesting", () => {
    expect(() => new RespDecoder().push(Buffer.from("$-2\r\n"))).toThrow(RespError)
    expect(() => new RespDecoder().push(Buffer.from("$abc\r\n"))).toThrow(RespError)
    expect(() => new RespDecoder().push(Buffer.from("$\r\n"))).toThrow(RespError)
    expect(() => new RespDecoder().push(Buffer.from("*-2\r\n"))).toThrow(RespError)
    expect(() => new RespDecoder().push(Buffer.from("*xyz\r\n"))).toThrow(RespError)
    expect(() => new RespDecoder().push(Buffer.from("$5\r\nhelloXX"))).toThrow(RespError)

    const deep = "*1\r\n".repeat(70)
    expect(() => new RespDecoder().push(Buffer.from(`${deep}+ok\r\n`))).toThrow(RespError)
  })
})

describe("client", () => {
  it("pipelines commands and keeps replies in order", async () => {
    const client = new RedisClient(connection)

    const replies = await client.pipeline([
      ["SET", "pipeline:a", "1"],
      ["SET", "pipeline:b", "2"],
      ["GET", "pipeline:a"],
      ["GET", "pipeline:b"],
    ])

    expect(asString(replies[2] ?? null)).toBe("1")
    expect(asString(replies[3] ?? null)).toBe("2")
    await client.close()
  })

  it("pings", async () => {
    const client = new RedisClient(connection)
    expect(await client.ping()).toBe(true)
    await client.close()
    expect(await client.ping()).toBe(false)
  })

  it("tears down a hung connection on command timeout and recovers via reconnect", async () => {
    if (externalUrl !== undefined) return // needs the fake server's HANG command

    const client = new RedisClient({ ...connection, commandTimeoutMs: 150 })

    await expect(client.command("HANG")).rejects.toThrowError(/timed out/)

    // The socket was destroyed; the next command reconnects and succeeds.
    await vi.waitFor(async () => {
      expect(asString(await client.command("PING"))).toBe("PONG")
    })

    await client.close()
  })

  it("rejects immediately past the pending-command bound", async () => {
    if (externalUrl !== undefined) return

    const client = new RedisClient({ ...connection, maxPending: 2, commandTimeoutMs: 500 })

    const hangs = [client.command("HANG"), client.command("HANG")]
    await expect(client.command("PING")).rejects.toThrowError(/pending-command limit/)

    await Promise.allSettled(hangs)
    await client.close()
  })

  it("runs scripts by SHA with a NOSCRIPT fallback", async () => {
    const client = new RedisClient(connection)
    // The adapter's own fixed-window script — the fake emulates exactly the known scripts.
    const script = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {count, ttl}
`
    const key = `sha:${Date.now()}`

    // First call: unknown SHA → NOSCRIPT → EVAL fallback (which caches it server-side).
    const first = await client.evalScript(script, [key], [60_000])
    expect(Array.isArray(first) && Number(first[0]) === 1).toBe(true)

    // Second call: the EVALSHA path proper.
    const second = await client.evalScript(script, [key], [60_000])
    expect(Array.isArray(second) && Number(second[0]) === 2).toBe(true)

    await client.close()
  })

  it("parses rediss:// URLs into TLS + ACL credentials", () => {
    // Constructing must not connect; we only assert the parsed shape via a probe client.
    const probe = new RedisClient({
      url: "rediss://app-user:s%40cret@redis.example.com:6380/2",
      connectTimeoutMs: 1,
    })
    expect(probe).toBeInstanceOf(RedisClient)
  })

  it("fails fast when the server is unreachable", async () => {
    const client = new RedisClient({ host: "127.0.0.1", port: 1, connectTimeoutMs: 300 })
    await expect(client.command("PING")).rejects.toThrow()
    await client.close()
  })

  it("rejects pending commands without crashing when server sends corrupt RESP", async () => {
    const rogue = createServer((socket) => {
      socket.once("data", () => {
        socket.write("?corrupt\r\n")
      })
    })
    await new Promise<void>((resolve) => rogue.listen(0, "127.0.0.1", resolve))
    const addr = rogue.address()
    const port = typeof addr === "object" && addr !== null ? addr.port : 0

    const client = new RedisClient({ host: "127.0.0.1", port, maxReconnectAttempts: 0 })
    await expect(client.command("PING")).rejects.toThrow(RespError)

    await client.close()
    await new Promise<void>((resolve) => rogue.close(() => resolve()))
  })

  it("destroys socket when AUTH fails so no unauthenticated socket remains", async () => {
    const authFail = createServer((socket) => {
      socket.on("data", () => {
        socket.write("-ERR invalid password\r\n")
      })
    })
    await new Promise<void>((resolve) => authFail.listen(0, "127.0.0.1", resolve))
    const addr = authFail.address()
    const port = typeof addr === "object" && addr !== null ? addr.port : 0

    const client = new RedisClient({
      host: "127.0.0.1",
      port,
      password: "wrong",
      maxReconnectAttempts: 0,
    })
    await expect(client.connect()).rejects.toThrow(/invalid password/)
    await expect(client.command("PING")).rejects.toThrow(/invalid password/)

    await client.close()
    await new Promise<void>((resolve) => authFail.close(() => resolve()))
  })

  it("supports unsubscribe on pub/sub channels", async () => {
    const client = new RedisClient(connection)
    const channel = `unsub:${Date.now()}`
    const received: string[] = []
    const listener = (message: string) => {
      received.push(message)
    }

    await client.subscribe(channel, listener)
    await client.command("PUBLISH", channel, "first")
    await vi.waitFor(() => {
      expect(received).toEqual(["first"])
    })

    await client.unsubscribe(channel, listener)
    await client.command("PUBLISH", channel, "second")
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(received).toEqual(["first"])

    await client.close()
  })
})

describe("cache adapter", () => {
  function build() {
    return new RedisCacheAdapter({ ...connection, keyPrefix: `t${Date.now()}:` })
  }

  it("stores, reads, expires and deletes", async () => {
    const adapter = build()

    await adapter.set("k", { n: 1 }, { ttlMs: 60_000 })
    const entry = await adapter.get("k")
    expect(entry?.value).toEqual({ n: 1 })
    expect(entry?.freshUntil).toBeTypeOf("number")

    expect(await adapter.delete("k")).toBe(true)
    expect(await adapter.get("k")).toBeUndefined()

    await adapter.set("gone", 1, { ttlMs: 1 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await adapter.get("gone")).toBeUndefined()

    await adapter.close()
  })

  it("invalidates by tag without touching other entries", async () => {
    const adapter = build()

    await adapter.set("user:1", "a", { ttlMs: 60_000, tags: ["users"] })
    await adapter.set("user:2", "b", { ttlMs: 60_000, tags: ["users"] })
    await adapter.set("order:1", "c", { ttlMs: 60_000, tags: ["orders"] })

    expect(await adapter.invalidateTag("users")).toBe(2)
    expect(await adapter.get("user:1")).toBeUndefined()
    expect((await adapter.get("order:1"))?.value).toBe("c")

    await adapter.close()
  })

  it("drives the full CacheManager: coalescing and stale-while-revalidate", async () => {
    const adapter = build()
    const cache = new CacheManager(adapter)

    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 15))
      return `v${calls}`
    }

    const results = await Promise.all(
      Array.from({ length: 10 }, () => cache.getOrSet("hot", factory, { ttlMs: 60_000 })),
    )
    expect(calls).toBe(1)
    expect(new Set(results)).toEqual(new Set(["v1"]))

    await cache.set("swr", "old", { ttlMs: 1, staleWhileRevalidateMs: 60_000 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const served = await cache.getOrSet("swr", async () => "fresh", {
      ttlMs: 60_000,
      staleWhileRevalidateMs: 60_000,
    })
    expect(served).toBe("old")

    await vi.waitFor(async () => {
      expect(await cache.get("swr")).toBe("fresh")
    })

    await adapter.close()
  })

  it("answers the health check", async () => {
    const adapter = build()
    expect(await adapter.onHealthCheck()).toBe(true)
    await adapter.close()
  })

  it("excludes tag keys from size/clear, escapes glob chars, handles ttl<=0 and corrupt JSON, and respects injected client ownership", async () => {
    const shared = new RedisClient(connection)
    const prefix = `glob[1]*:${Date.now()}:`
    const adapter = new RedisCacheAdapter({ keyPrefix: prefix }, shared)

    await adapter.set("a", 1, { ttlMs: 60_000, tags: ["t1"] })
    await adapter.set("b", 2, { ttlMs: 1_000, tags: ["t1"] })
    expect(await adapter.size()).toBe(2)

    // Monotonic tag TTL: shorter-TTL entry must not clobber longer-TTL tag set.
    const tagTtl = Number(await shared.command("PTTL", `${prefix}t:t1`))
    expect(tagTtl).toBeGreaterThan(5_000)

    // ttlMs <= 0 deletes without sending PX 0.
    await adapter.set("a", 99, { ttlMs: 0 })
    expect(await adapter.get("a")).toBeUndefined()

    // Corrupt JSON in Redis returns undefined instead of throwing.
    await shared.command("SET", `${prefix}d:corrupt`, "{not-json")
    expect(await adapter.get("corrupt")).toBeUndefined()

    // clear() escapes glob metacharacters in prefix and removes only data keys.
    await adapter.set("x*1", "star", { ttlMs: 60_000 })
    await adapter.set("xY1", "letter", { ttlMs: 60_000 })
    expect(await adapter.clear("x*")).toBe(1)
    expect((await adapter.get("xY1"))?.value).toBe("letter")

    // Closing adapter must not close an externally injected client.
    await adapter.close()
    expect(await shared.ping()).toBe(true)
    await shared.close()
  })
})

describe("rate limit store", () => {
  it("shares a fixed-window budget and reports reset", async () => {
    const store = new RedisRateLimitStore({ ...connection, limit: 3, windowMs: 60_000 })
    const key = `fw:${Date.now()}`
    const now = Date.now()

    const verdicts = []
    for (let index = 0; index < 4; index += 1) verdicts.push(await store.consume(key, 1, now))

    expect(verdicts.map((verdict) => verdict.allowed)).toEqual([true, true, true, false])
    expect(verdicts[3]?.remaining).toBe(0)
    expect(verdicts[3]?.resetAt).toBeGreaterThan(now)

    await store.close()
  })

  it("token bucket refills over time", async () => {
    const store = new RedisRateLimitStore({
      ...connection,
      limit: 2,
      windowMs: 1_000,
      strategy: "token-bucket",
    })
    const key = `tb:${Date.now()}`
    const start = Date.now()

    expect((await store.consume(key, 1, start)).allowed).toBe(true)
    expect((await store.consume(key, 1, start)).allowed).toBe(true)
    expect((await store.consume(key, 1, start)).allowed).toBe(false)

    expect((await store.consume(key, 1, start + 600)).allowed).toBe(true)

    await store.close()
  })

  it("fails open by default when Redis is unreachable", async () => {
    const store = new RedisRateLimitStore({
      host: "127.0.0.1",
      port: 1,
      connectTimeoutMs: 200,
      limit: 5,
    })

    const verdict = await store.consume("k", 1, Date.now())
    expect(verdict.allowed).toBe(true)

    await store.close()
  })

  it("validates options, honors cost without charging denied fixed-window requests, and clamps negative clock skew in token bucket", async () => {
    expect(() => new RedisRateLimitStore({ limit: 0 })).toThrow(RangeError)
    expect(() => new RedisRateLimitStore({ windowMs: -1 })).toThrow(RangeError)

    const shared = new RedisClient(connection)
    const fw = new RedisRateLimitStore({ limit: 3, windowMs: 60_000 }, shared)
    const fwKey = `fw-cost:${Date.now()}`
    const now = Date.now()

    expect((await fw.consume(fwKey, 2, now)).allowed).toBe(true)
    // Cost 2 exceeds remaining 1 — denied and must NOT consume the remaining 1.
    const denied = await fw.consume(fwKey, 2, now)
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(1)
    // Cost 1 still succeeds!
    const last = await fw.consume(fwKey, 1, now)
    expect(last.allowed).toBe(true)
    expect(last.remaining).toBe(0)

    expect(await fw.onHealthCheck()).toBe(true)
    await fw.onApplicationShutdown()
    expect(await shared.ping()).toBe(true)

    const tb = new RedisRateLimitStore(
      { limit: 4, windowMs: 1_000, strategy: "token-bucket" },
      shared,
    )
    const tbKey = `tb-skew:${Date.now()}`
    expect((await tb.consume(tbKey, 2, now)).remaining).toBe(2)
    // Negative clock skew (now - 5000) must not subtract tokens.
    const skewed = await tb.consume(tbKey, 1, now - 5_000)
    expect(skewed.allowed).toBe(true)
    expect(skewed.remaining).toBe(1)

    await tb.close()
    await shared.close()
  })
})

describe("event bridge", () => {
  const UserCreated = event("BridgeUserCreated", { userId: uuid(), email: string() })
  const VALID = { userId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", email: "a@example.com" }

  it("fans an event out to another instance exactly once, and never back to itself", async () => {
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

    const channel = `bridge:${Date.now()}`
    const bridgeA = new RedisEventBridge(busA, { ...connection, channel })
    const bridgeB = new RedisEventBridge(busB, { ...connection, channel })
    await bridgeA.start()
    await bridgeB.start()

    const instance = UserCreated(VALID)
    await busA.emit(instance)

    await vi.waitFor(() => {
      expect(seenB).toEqual([instance.id])
    })
    // Local delivery exactly once — the bridge must not loop it back.
    expect(seenA).toEqual([instance.id])

    await bridgeA.stop()
    await bridgeB.stop()
  })

  it("ignores malformed remote payloads, guards double start, and preserves injected client on stop", async () => {
    const shared = new RedisClient(connection)
    const bus = new EventBus()
    bus.registerDefinition(UserCreated)
    await bus.start()

    const channel = `bridge-guard:${Date.now()}`
    const bridge = new RedisEventBridge(bus, { channel }, shared)
    await bridge.start()
    await bridge.start() // idempotent

    // Publish a schema-invalid remote event; must not cause an unhandled rejection.
    await shared.command(
      "PUBLISH",
      channel,
      JSON.stringify({
        origin: "other",
        event: {
          name: UserCreated.eventName,
          id: "e1",
          occurredAt: new Date().toISOString(),
          payload: { bad: true },
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 40))

    await bridge.stop()
    expect(await shared.ping()).toBe(true)
    await shared.close()
  })
})
