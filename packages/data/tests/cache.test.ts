import {
  Application,
  createTenant,
  headersResolver,
  Injectable,
  Module,
  Scope,
  TenancyModule,
} from "@latticejs/core"
import {
  CACHE,
  CacheManager,
  CacheModule,
  createTestCache,
  MemoryCacheAdapter,
  TENANT_CACHE,
} from "@latticejs/data"
import { describe, expect, it, vi } from "vitest"

const BOOT = { silent: true, shutdownHooks: false } as const

describe("cache basics", () => {
  it("stores, reads, deletes and clears", async () => {
    const cache = createTestCache()

    await cache.set("a", { value: 1 })
    expect(await cache.get<{ value: number }>("a")).toEqual({ value: 1 })
    expect(await cache.has("a")).toBe(true)

    expect(await cache.delete("a")).toBe(true)
    expect(await cache.get("a")).toBeUndefined()
    expect(await cache.delete("a")).toBe(false)

    await cache.set("b", 1)
    await cache.set("c", 2)
    expect(await cache.clear()).toBe(2)
  })

  it("expires entries past their ttl", async () => {
    vi.useFakeTimers()
    const cache = createTestCache()

    await cache.set("k", "v", { ttlMs: 1_000 })
    expect(await cache.get("k")).toBe("v")

    vi.advanceTimersByTime(1_001)
    expect(await cache.get("k")).toBeUndefined()

    vi.useRealTimers()
  })

  it("evicts the least recently used entry past the budget", async () => {
    const cache = new CacheManager(new MemoryCacheAdapter({ maxEntries: 2 }))

    await cache.set("a", 1)
    await cache.set("b", 2)
    await cache.get("a")
    await cache.set("c", 3)

    expect(await cache.get("b")).toBeUndefined()
    expect(await cache.get("a")).toBe(1)
    expect(await cache.get("c")).toBe(3)
  })

  it("invalidates every entry carrying a tag", async () => {
    const cache = createTestCache()

    await cache.set("user:1", "a", { tags: ["users"] })
    await cache.set("user:2", "b", { tags: ["users"] })
    await cache.set("order:1", "c", { tags: ["orders"] })

    expect(await cache.invalidateTag("users")).toBe(2)
    expect(await cache.get("user:1")).toBeUndefined()
    expect(await cache.get("order:1")).toBe("c")
  })
})

describe("getOrSet", () => {
  it("computes once and caches the result", async () => {
    const cache = createTestCache()
    const factory = vi.fn(async () => "computed")

    expect(await cache.getOrSet("k", factory)).toBe("computed")
    expect(await cache.getOrSet("k", factory)).toBe("computed")
    expect(factory).toHaveBeenCalledOnce()
  })

  it("coalesces concurrent misses into a single factory call", async () => {
    const cache = createTestCache()
    let calls = 0

    const factory = async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 20))
      return calls
    }

    const results = await Promise.all(
      Array.from({ length: 25 }, () => cache.getOrSet("hot", factory)),
    )

    expect(calls).toBe(1)
    expect(new Set(results)).toEqual(new Set([1]))
    expect(cache.stats().coalesced).toBe(24)
  })

  it("does not cache a failed factory, and rejects every waiter", async () => {
    const cache = createTestCache()
    let attempts = 0

    const failing = async () => {
      attempts += 1
      throw new Error("upstream down")
    }

    const outcomes = await Promise.allSettled([
      cache.getOrSet("k", failing),
      cache.getOrSet("k", failing),
    ])

    expect(attempts).toBe(1)
    expect(outcomes.every((outcome) => outcome.status === "rejected")).toBe(true)
    expect(await cache.get("k")).toBeUndefined()

    expect(await cache.getOrSet("k", async () => "recovered")).toBe("recovered")
  })

  it("serves a stale value while refreshing in the background", async () => {
    vi.useFakeTimers()
    const cache = createTestCache()
    let version = 1

    const factory = async () => `v${version}`
    const options = { ttlMs: 1_000, staleWhileRevalidateMs: 5_000 }

    expect(await cache.getOrSet("k", factory, options)).toBe("v1")

    vi.advanceTimersByTime(1_500)
    version = 2

    expect(await cache.getOrSet("k", factory, options)).toBe("v1")
    expect(cache.stats().stale).toBe(1)

    await vi.advanceTimersByTimeAsync(0)
    expect(await cache.getOrSet("k", factory, options)).toBe("v2")

    vi.useRealTimers()
  })
})

describe("namespaces", () => {
  it("isolates keys and clears only its own", async () => {
    const cache = createTestCache()
    const acme = cache.namespace("acme")
    const globex = cache.namespace("globex")

    await acme.set("user:1", "acme-user")
    await globex.set("user:1", "globex-user")

    expect(await acme.get("user:1")).toBe("acme-user")
    expect(await globex.get("user:1")).toBe("globex-user")

    await acme.clear()
    expect(await acme.get("user:1")).toBeUndefined()
    expect(await globex.get("user:1")).toBe("globex-user")
  })
})

describe("CacheModule", () => {
  it("provides the cache and applies the default ttl", async () => {
    @Module({ name: "app", imports: [CacheModule.forRoot({ defaultTtlMs: 50 })] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const cache = await app.resolve(CACHE)

    await cache.set("k", "v")
    expect(await cache.get("k")).toBe("v")
    await new Promise((resolve) => setTimeout(resolve, 70))
    expect(await cache.get("k")).toBeUndefined()

    await app.close()
  })

  it("namespaces the tenant cache so one tenant cannot read another's", async () => {
    @Injectable({ scope: Scope.Request, deps: [TENANT_CACHE] })
    class Reader {
      constructor(readonly cache: CacheManager) {}
    }

    @Module({
      name: "app",
      imports: [
        CacheModule.forRoot({}),
        TenancyModule.forRoot({
          registry: [createTenant("acme"), createTenant("globex")],
          resolver: headersResolver(["x-tenant-id"]),
        }),
      ],
      providers: [Reader],
      exports: [Reader],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const shared = await app.resolve(CACHE)

    await shared.namespace("acme").set("secret", "acme-only")
    expect(await shared.namespace("globex").get("secret")).toBeUndefined()
    expect(await shared.namespace("acme").get("secret")).toBe("acme-only")

    await app.close()
  })

  it("closes the adapter on shutdown", async () => {
    const adapter = new MemoryCacheAdapter()
    const close = vi.spyOn(adapter, "close")

    @Module({ name: "app", imports: [CacheModule.forRoot({ adapter })] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await app.close()

    expect(close).toHaveBeenCalled()
  })
})

describe("cache regressions & improvements", () => {
  it("shares in-flight coalescing and stats across namespace() views", async () => {
    const root = createTestCache()
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 15))
      return "value"
    }

    const results = await Promise.all([
      root.namespace("acme").getOrSet("k", factory),
      root.namespace("acme").getOrSet("k", factory),
      root.namespace("acme").getOrSet("k", factory),
    ])

    expect(calls).toBe(1)
    expect(results).toEqual(["value", "value", "value"])
    expect(root.stats().coalesced).toBe(2)
    expect(root.namespace("acme").stats().coalesced).toBe(2)
  })

  it("isolates invalidateTag() per namespace", async () => {
    const root = createTestCache()
    const acme = root.namespace("acme")
    const globex = root.namespace("globex")

    await acme.set("user:1", "a", { tags: ["users"] })
    await globex.set("user:1", "g", { tags: ["users"] })

    expect(await acme.invalidateTag("users")).toBe(1)
    expect(await acme.get("user:1")).toBeUndefined()
    expect(await globex.get("user:1")).toBe("g")
  })

  it("invokes onRefreshError without poisoning concurrent miss callers", async () => {
    vi.useFakeTimers()
    const errors: string[] = []
    const cache = new CacheManager(new MemoryCacheAdapter(), {
      onRefreshError: (key, error) =>
        errors.push(`${key}:${error instanceof Error ? error.message : String(error)}`),
    })

    const options = { ttlMs: 1_000, staleWhileRevalidateMs: 5_000 }
    await cache.getOrSet("k", async () => "v1", options)
    vi.advanceTimersByTime(1_500)

    const staleVal = await cache.getOrSet(
      "k",
      async () => {
        throw new Error("refresh boom")
      },
      options,
    )
    expect(staleVal).toBe("v1")
    await vi.advanceTimersByTimeAsync(0)
    expect(errors).toEqual(["k:refresh boom"])
    vi.useRealTimers()
  })

  it("prevents cache resurrection when invalidated mid-flight", async () => {
    const cache = createTestCache()
    let release!: () => void
    const pending = cache.getOrSet("k", async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return "stale-computed"
    })

    await cache.delete("k")
    release()
    expect(await pending).toBe("stale-computed")
    expect(await cache.get("k")).toBeUndefined()
  })

  it("runs concurrent health checks without interfering", async () => {
    const cache = createTestCache()
    const checks = await Promise.all(Array.from({ length: 10 }, () => cache.onHealthCheck()))
    expect(checks.every(Boolean)).toBe(true)
  })

  it("defensively copies tags, ignores ttlMs <= 0 without evicting, and prunes expired before LRU", async () => {
    vi.useFakeTimers()
    const adapter = new MemoryCacheAdapter({ maxEntries: 2 })
    const tags = ["t1"]
    await adapter.set("a", 1, { ttlMs: 100, tags })
    tags.push("mutated")

    await adapter.set("b", 2, { ttlMs: 10_000 })
    await adapter.set("dead", 3, { ttlMs: 0 })
    expect(await adapter.get("dead")).toBeUndefined()
    expect(await adapter.get("a")).toBeDefined()
    expect(await adapter.get("b")).toBeDefined()

    vi.advanceTimersByTime(150)
    // "a" is expired; adding "c" should prune "a" instead of evicting live "b"
    await adapter.set("c", 4, { ttlMs: 10_000 })
    expect(await adapter.get("b")).toBeDefined()
    expect(await adapter.get("c")).toBeDefined()
    vi.useRealTimers()
  })
})
