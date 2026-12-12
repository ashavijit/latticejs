import {
  AppError,
  Application,
  buildGraph,
  CachingTenantRegistry,
  Container,
  createContext,
  createLogger,
  createTenant,
  currentTenant,
  defineModule,
  defineService,
  env,
  headerResolver,
  Injectable,
  Module,
  mapResolver,
  normalizeGraph,
  parseGraph,
  pathResolver,
  runInContext,
  Scope,
  serializeGraph,
  TenantScopeManager,
  tenantProvider,
  token,
  validateGraph,
} from "@latticejs/core"
import { describe, expect, it } from "vitest"

describe("core graph & DI regressions", () => {
  it("detects transitive scope widening through useExisting and Transient intermediaries", () => {
    const ReqTok = token<string>("ReqTok")
    const AliasTok = token<string>("AliasTok")
    const TransTok = token<string>("TransTok")
    const SingTok = token<string>("SingTok")

    const AppModule = defineModule({
      name: "app",
      providers: [
        { provide: ReqTok, scope: Scope.Request, useFactory: () => "req" },
        { provide: AliasTok, useExisting: ReqTok },
        {
          provide: TransTok,
          scope: Scope.Transient,
          inject: [AliasTok],
          useFactory: (v: string) => v,
        },
        {
          provide: SingTok,
          scope: Scope.Singleton,
          inject: [TransTok],
          useFactory: (v: string) => v,
        },
      ],
      exports: [SingTok],
    })

    const { graph, unresolved } = buildGraph(AppModule)
    const issues = validateGraph(graph, unresolved)
    const widening = issues.filter((issue) => issue.rule === "scope-widening")

    expect(widening).toHaveLength(1)
    expect(widening[0]?.location).toBe("provider:app/SingTok")
    expect(widening[0]?.trace).toEqual([
      "SingTok (singleton)",
      "TransTok (transient)",
      "AliasTok (transient)",
      "ReqTok (request)",
    ])
  })

  it("detects cycles through tenant variants and does not flag variant nodes as unused", () => {
    const Pricing = token<string>("Pricing")
    const Tax = token<string>("Tax")

    const CyclicMod = defineModule({
      name: "cyclic",
      providers: [
        tenantProvider({
          provide: Pricing,
          byTenant: {
            acme: { useFactory: (tax: string) => tax, inject: [Tax] },
          },
          fallback: { useValue: "std" },
        }),
        { provide: Tax, scope: Scope.Tenant, inject: [Pricing], useFactory: (p: string) => p },
      ],
      exports: [Pricing],
    })

    const { graph, unresolved } = buildGraph(CyclicMod)
    const issues = validateGraph(graph, unresolved)

    expect(issues.some((issue) => issue.rule === "circular-dependency")).toBe(true)
    expect(issues.filter((issue) => issue.rule === "unused-provider")).toEqual([])
  })

  it("deduplicates cycles by node id rather than display name", () => {
    const A1 = token<string>("Shared")
    const B1 = token<string>("Other")
    const A2 = token<string>("Shared")
    const B2 = token<string>("Other")

    const Mod1 = defineModule({
      name: "m1",
      providers: [
        { provide: A1, inject: [B1], useFactory: (b: string) => b },
        { provide: B1, inject: [A1], useFactory: (a: string) => a },
      ],
    })
    const Mod2 = defineModule({
      name: "m2",
      providers: [
        { provide: A2, inject: [B2], useFactory: (b: string) => b },
        { provide: B2, inject: [A2], useFactory: (a: string) => a },
      ],
    })
    const Root = defineModule({ name: "root", imports: [Mod1, Mod2] })

    const { graph, unresolved } = buildGraph(Root)
    const cycles = validateGraph(graph, unresolved).filter(
      (issue) => issue.rule === "circular-dependency",
    )
    expect(cycles).toHaveLength(2)
  })

  it("counts only own exported providers in over-exposed-module", () => {
    const Ext1 = token<string>("Ext1")
    const Ext2 = token<string>("Ext2")
    const P1 = token<string>("P1")
    const P2 = token<string>("P2")
    const P3 = token<string>("P3")
    const P4 = token<string>("P4")

    const Shared = defineModule({
      name: "shared",
      providers: [
        { provide: Ext1, useValue: "1" },
        { provide: Ext2, useValue: "2" },
      ],
      exports: [Ext1, Ext2],
    })
    const Feature = defineModule({
      name: "feature",
      imports: [Shared],
      providers: [
        { provide: P1, useValue: "1" },
        { provide: P2, useValue: "2" },
        { provide: P3, useValue: "3" },
        { provide: P4, useValue: "4" },
      ],
      // Exports 2 own + 2 re-exported = 4 exports, but only 2 of its 4 own providers!
      exports: [P1, P2, Ext1, Ext2],
    })

    const { graph, unresolved } = buildGraph(Feature)
    const overExposed = validateGraph(graph, unresolved).filter(
      (issue) => issue.rule === "over-exposed-module",
    )
    expect(overExposed).toHaveLength(0)
  })

  it("deduplicates DependencyEdges when injecting the same token twice", async () => {
    const Dep = token<string>("Dep")
    const Consumer = token<string>("Consumer")

    const AppModule = defineModule({
      name: "app",
      providers: [
        { provide: Dep, useValue: "ok" },
        {
          provide: Consumer,
          inject: [Dep, Dep],
          useFactory: (a: string, b: string) => `${a}:${b}`,
        },
      ],
      exports: [Consumer],
    })

    const { graph, bindings } = buildGraph(AppModule)
    const edgesFromConsumer = graph.dependencies.filter((e) => e.from === "provider:app/Consumer")
    expect(edgesFromConsumer).toHaveLength(1)

    const container = new Container(graph, bindings)
    expect(await container.resolve(Consumer)).toBe("ok:ok")
  })

  it("evicts rejected promises from container cache so transient failures can recover", async () => {
    let attempts = 0
    const Flaky = token<string>("Flaky")
    const AppModule = defineModule({
      name: "app",
      providers: [
        {
          provide: Flaky,
          useFactory: async () => {
            attempts += 1
            if (attempts === 1) throw new Error("transient boom")
            return "recovered"
          },
        },
      ],
      exports: [Flaky],
    })

    const { graph, bindings } = buildGraph(AppModule)
    const container = new Container(graph, bindings)

    await expect(container.resolve(Flaky)).rejects.toThrow("transient boom")
    expect(await container.resolve(Flaky)).toBe("recovered")
  })

  it("does not leak Scope.Transient disposables into root scope", async () => {
    let disposed = 0
    const Ephemeral = token<{ dispose(): void }>("Ephemeral")
    const AppModule = defineModule({
      name: "app",
      providers: [
        {
          provide: Ephemeral,
          scope: Scope.Transient,
          useFactory: () => ({
            dispose() {
              disposed += 1
            },
          }),
        },
      ],
      exports: [Ephemeral],
    })

    const { graph, bindings } = buildGraph(AppModule)
    const container = new Container(graph, bindings)

    await container.resolve(Ephemeral)
    await container.resolve(Ephemeral)
    await container.dispose()
    expect(disposed).toBe(0)
  })

  it("continues disposing remaining resources in closeScope when one throws", async () => {
    const order: string[] = []
    const First = token<{ dispose(): void }>("First")
    const Second = token<{ dispose(): void }>("Second")

    const AppModule = defineModule({
      name: "app",
      providers: [
        {
          provide: First,
          scope: Scope.Request,
          useFactory: () => ({
            dispose() {
              order.push("first")
            },
          }),
        },
        {
          provide: Second,
          scope: Scope.Request,
          inject: [First],
          useFactory: () => ({
            dispose() {
              order.push("second")
              throw new Error("second failed")
            },
          }),
        },
      ],
      exports: [Second],
    })

    const { graph, bindings } = buildGraph(AppModule)
    const container = new Container(graph, bindings)
    const scope = container.createRequestScope()

    await container.resolve(Second, { scope })
    await expect(container.closeScope(scope)).rejects.toThrow("second failed")
    expect(order).toEqual(["second", "first"])
  })

  it("runs lifecycle hooks in topological dependency order regardless of provider declaration order", async () => {
    const events: string[] = []

    @Injectable()
    class Database {
      onModuleInit() {
        events.push("init:db")
      }
      onModuleDestroy() {
        events.push("destroy:db")
      }
    }

    @Injectable({ deps: [Database] })
    class Repo {
      constructor(readonly db: Database) {}
      onModuleInit() {
        events.push("init:repo")
      }
      onModuleDestroy() {
        events.push("destroy:repo")
      }
    }

    // Declare Repo BEFORE Database to verify topological sorting
    @Module({
      name: "app",
      providers: [Repo, Database],
      exports: [Repo],
    })
    class AppModule {}

    const app = await Application.create(AppModule, { silent: true, shutdownHooks: false })
    await app.close()

    expect(events).toEqual(["init:db", "init:repo", "destroy:repo", "destroy:db"])
  })

  it("guards prototype properties in tenant variants and conditional providers", async () => {
    const Strategy = token<string>("Strategy")
    const Cond = token<string>("Cond")
    const FallbackSvc = defineService({ name: "FallbackSvc", factory: () => "fallback-cond" })

    const AppModule = defineModule({
      name: "app",
      providers: [
        tenantProvider({
          provide: Strategy,
          byTenant: { acme: { useValue: "acme-strategy" } },
          fallback: { useValue: "default-strategy" },
        }),
        {
          provide: Cond,
          when: () => "toString",
          cases: { prod: FallbackSvc },
          fallback: FallbackSvc,
        },
      ],
      exports: [Strategy, Cond],
    })

    const app = await Application.create(AppModule, { silent: true, shutdownHooks: false })
    const scope = app.container.createTenantScope("toString")
    expect(await app.container.resolve(Strategy, { scope })).toBe("default-strategy")
    expect(await app.resolve(Cond)).toBe("fallback-cond")
    await app.close()
  })
})

describe("tenancy, config, errors, logger, context & application regressions", () => {
  it("currentTenant returns undefined outside context", () => {
    expect(currentTenant()).toBeUndefined()
  })

  it("TenantScopeManager does not evict a newly acquired scope under capacity pressure", async () => {
    const AppModule = defineModule({ name: "app", providers: [] })
    const { graph, bindings } = buildGraph(AppModule)
    const container = new Container(graph, bindings)
    const manager = new TenantScopeManager(container, { maxTenants: 1 })

    const lease1 = manager.acquire(createTenant("t1"))
    lease1.release()

    const lease2 = manager.acquire(createTenant("t2"))
    await Promise.resolve()
    expect(manager.stats().inUse).toBe(1)
    expect(manager.stats().warm).toBe(1)

    lease2.release()
    await manager.close()
  })

  it("CachingTenantRegistry bounds cache size with LRU and deduplicates concurrent loads", async () => {
    let loads = 0
    const registry = new CachingTenantRegistry({
      maxEntries: 2,
      load: async (id) => {
        loads += 1
        await new Promise((r) => setTimeout(r, 10))
        return createTenant(id)
      },
    })

    const [a1, a2] = await Promise.all([registry.find("a"), registry.find("a")])
    expect(a1?.id).toBe("a")
    expect(a2?.id).toBe("a")
    expect(loads).toBe(1)

    await registry.find("b")
    await registry.find("c") // evicts "a"
    await registry.find("a") // reloads "a"
    expect(loads).toBe(4)
  })

  it("mapResolver uses Object.hasOwn and pathResolver strips query strings", async () => {
    const mapped = mapResolver(headerResolver("x-code"), { ACME: "acme" })
    expect(
      await mapped.resolve({
        headers: { "x-code": "constructor" },
        host: undefined,
        path: undefined,
        query: {},
        claims: undefined,
      }),
    ).toBeUndefined()

    const byPath = pathResolver({ prefix: "t" })
    expect(
      byPath.resolve({
        headers: {},
        host: undefined,
        path: "/t/acme?foo=bar#hash",
        query: {},
        claims: undefined,
      }),
    ).toBe("acme")
  })

  it("AppError uses cross-realm brand and omits empty requestId in JSON.stringify", () => {
    const err = new AppError("Not found", { code: "NOT_FOUND", status: 404 })
    expect(AppError.is(err)).toBe(true)
    expect(AppError.is({ [Symbol.for("lattice.app-error")]: true })).toBe(true)
    expect(AppError.is({})).toBe(false)

    expect(err.toJSON("req_123").error.requestId).toBe("req_123")
    const serialized = JSON.parse(JSON.stringify(err)) as { error: { requestId?: string } }
    expect(serialized.error.requestId).toBeUndefined()
  })

  it("env redacts secrets in validation errors and rejects whitespace-only numbers/ports", () => {
    const secretPort = env.port("SECRET_PORT").secret()
    const bad = secretPort.read({ SECRET_PORT: "super-secret-value" })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.reason).toContain("[REDACTED]")
      expect(bad.reason).not.toContain("super-secret-value")
    }

    expect(env.number("NUM").read({ NUM: "   " }).ok).toBe(false)
    expect(env.port("PORT").read({ PORT: "   " }).ok).toBe(false)
  })

  it("logger handles Error, Date, BigInt, circular refs, base redaction, and ambient context", () => {
    const lines: string[] = []
    const logger = createLogger({
      level: "info",
      base: { service: "api", apiKey: "secret-base-key" },
      sink: (line) => lines.push(line),
    })

    const circular: Record<string, unknown> = { ok: true }
    circular.self = circular

    const { graph, bindings } = buildGraph(defineModule({ name: "app" }))
    const container = new Container(graph, bindings)
    const ctx = createContext({
      container,
      scope: () => container.createRequestScope(),
      logger,
      correlation: { requestId: "req_abc", traceId: "trace_1", spanId: "span_1" },
      tenant: createTenant("acme"),
    })

    runInContext(ctx, () => {
      logger.info("event", {
        err: new Error("kaboom"),
        when: new Date("2026-01-01T00:00:00.000Z"),
        big: 42n,
        circular,
        jwtToken: "my-jwt",
      })
    })

    const record = JSON.parse(lines[0] as string) as Record<string, unknown>
    expect(record.apiKey).toBe("[redacted]")
    expect(record.jwtToken).toBe("[redacted]")
    expect(record.requestId).toBe("req_abc")
    expect(record.traceId).toBe("trace_1")
    expect(record.spanId).toBe("span_1")
    expect(record.tenantId).toBe("acme")
    expect(record.when).toBe("2026-01-01T00:00:00.000Z")
    expect(record.big).toBe("42")
    expect((record.err as { message: string }).message).toBe("kaboom")
    expect((record.circular as { self: string }).self).toBe("[Circular]")
  })

  it("createContext allocates distinct AbortSignals per context", () => {
    const { graph, bindings } = buildGraph(defineModule({ name: "app" }))
    const container = new Container(graph, bindings)
    const logger = createLogger({ sink: () => undefined })

    const c1 = createContext({ container, scope: () => container.createRequestScope(), logger })
    const c2 = createContext({ container, scope: () => container.createRequestScope(), logger })
    expect(c1.signal).not.toBe(c2.signal)
  })

  it("normalizeGraph sorts variant keys and parseGraph validates structure", () => {
    const Pricing = token<string>("Pricing")
    const Mod = defineModule({
      name: "app",
      providers: [
        tenantProvider({
          provide: Pricing,
          byTenant: { zeta: { useValue: "z" }, alpha: { useValue: "a" } },
        }),
      ],
      exports: [Pricing],
    })
    const { graph } = buildGraph(Mod)
    const normalized = normalizeGraph(graph)
    const node = normalized.providers.find((p) => p.name === "Pricing")
    expect(Object.keys(node?.variants?.byTenant ?? {})).toEqual(["alpha", "zeta"])

    expect(() => parseGraph("not-json")).toThrow()
    expect(() => parseGraph("{}")).toThrow()
    expect(parseGraph(serializeGraph(graph)).root).toBe("module:app")
  })

  it("Application overrides tenantProvider and skips original deps for useValue overrides", async () => {
    let depConstructed = 0
    const HeavyDep = token<string>("HeavyDep")
    const Service = token<string>("Service")
    const Pricing = token<string>("Pricing")

    const AppModule = defineModule({
      name: "app",
      providers: [
        {
          provide: HeavyDep,
          scope: Scope.Transient,
          useFactory: () => {
            depConstructed += 1
            return "heavy"
          },
        },
        { provide: Service, inject: [HeavyDep], useFactory: (d: string) => `real:${d}` },
        tenantProvider({
          provide: Pricing,
          byTenant: { acme: { useValue: "real-acme" } },
          fallback: { useValue: "real-fallback" },
        }),
      ],
      exports: [Service, Pricing],
    })

    const app = await Application.create(AppModule, {
      silent: true,
      shutdownHooks: false,
      overrides: [
        { provide: Service, useValue: "mock-service" },
        { provide: Pricing, useValue: "mock-pricing" },
      ],
    })

    expect(await app.resolve(Service)).toBe("mock-service")
    expect(depConstructed).toBe(0)

    const scope = app.container.createTenantScope("acme")
    expect(await app.container.resolve(Pricing, { scope })).toBe("mock-pricing")

    await app.close()
    await expect(app.listen()).rejects.toThrow("closed")
  })

  it("Application.inspect with allowInvalid returns all errors without throwing", async () => {
    const Missing = token<string>("Missing")
    const Broken = token<string>("Broken")
    const AppModule = defineModule({
      name: "app",
      providers: [{ provide: Broken, inject: [Missing], useFactory: (m: string) => m }],
    })

    const { issues } = await Application.inspect(AppModule, { allowInvalid: true })
    expect(issues.some((i) => i.rule === "unresolved-dependency")).toBe(true)
  })
})
