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

  it("fails fast when the server is unreachable", async () => {
    const client = new RedisClient({ host: "127.0.0.1", port: 1, connectTimeoutMs: 300 })
    await expect(client.command("PING")).rejects.toThrow()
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
})
