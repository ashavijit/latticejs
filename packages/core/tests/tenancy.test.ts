import { describe, expect, it, vi } from "vitest"
import {
  Application,
  type Container,
  claimResolver,
  compositeResolver,
  createTenant,
  defineModule,
  headersResolver,
  Injectable,
  Module,
  mapResolver,
  pathResolver,
  Scope,
  subdomainResolver,
  TenancyModule,
  type TenantHints,
  TenantScopeManager,
  tenantProvider,
  token,
} from "../src/index.js"

const BOOT = { silent: true, shutdownHooks: false } as const

const hints = (overrides: Partial<TenantHints> = {}): TenantHints => ({
  headers: {},
  host: undefined,
  path: undefined,
  query: {},
  claims: undefined,
  ...overrides,
})

describe("tenant resolvers", () => {
  it("reads the first header that carries a value", async () => {
    const resolver = headersResolver(["x-tenant-id", "x-org-id", "x-customer-code"])

    expect(await resolver.resolve(hints({ headers: { "x-org-id": "globex" } }))).toBe("globex")
    expect(
      await resolver.resolve(hints({ headers: { "x-tenant-id": "acme", "x-org-id": "globex" } })),
    ).toBe("acme")
    expect(await resolver.resolve(hints({ headers: { "x-tenant-id": "  " } }))).toBeUndefined()
  })

  it("reads a subdomain but never the apex or an excluded label", async () => {
    const resolver = subdomainResolver({ baseDomain: "app.example.com" })

    expect(await resolver.resolve(hints({ host: "acme.app.example.com" }))).toBe("acme")
    expect(await resolver.resolve(hints({ host: "acme.app.example.com:3000" }))).toBe("acme")
    expect(await resolver.resolve(hints({ host: "app.example.com" }))).toBeUndefined()
    expect(await resolver.resolve(hints({ host: "www.app.example.com" }))).toBeUndefined()
    expect(await resolver.resolve(hints({ host: "a.b.app.example.com" }))).toBeUndefined()
  })

  it("reads a path segment behind a prefix", async () => {
    const resolver = pathResolver({ prefix: "t" })

    expect(await resolver.resolve(hints({ path: "/t/acme/users" }))).toBe("acme")
    expect(await resolver.resolve(hints({ path: "/users" }))).toBeUndefined()
  })

  it("prefers a verified claim over a spoofable header", async () => {
    const resolver = compositeResolver([claimResolver("org_id"), headersResolver(["x-tenant-id"])])

    const resolved = await resolver.resolve(
      hints({ claims: { org_id: "trusted" }, headers: { "x-tenant-id": "spoofed" } }),
    )

    expect(resolved).toBe("trusted")
  })

  it("maps legacy codes onto canonical ids", async () => {
    const resolver = mapResolver(headersResolver(["x-customer-code"]), { "ACME-01": "acme" })

    expect(await resolver.resolve(hints({ headers: { "x-customer-code": "ACME-01" } }))).toBe(
      "acme",
    )
    expect(
      await resolver.resolve(hints({ headers: { "x-customer-code": "NOPE" } })),
    ).toBeUndefined()
  })
})

describe("per-tenant business logic", () => {
  interface Pricing {
    quote(amount: number): number
  }
  const PRICING = token<Pricing>("PricingStrategy")

  @Injectable()
  class StandardPricing implements Pricing {
    quote(amount: number): number {
      return amount
    }
  }

  @Injectable()
  class NegotiatedPricing implements Pricing {
    quote(amount: number): number {
      return amount * 0.8
    }
  }

  const AppModule = defineModule({
    name: "billing",
    providers: [
      tenantProvider({
        provide: PRICING,
        fallback: StandardPricing,
        byTenant: { acme: NegotiatedPricing },
      }),
    ],
    exports: [PRICING],
  })

  it("puts every variant in the graph as its own node", async () => {
    const app = await Application.create(AppModule, BOOT)
    const names = app.graph.providers.map((node) => node.id)

    expect(names).toContain("provider:billing/PricingStrategy")
    expect(names).toContain("provider:billing/PricingStrategy@acme")
    expect(names).toContain("provider:billing/PricingStrategy@*")

    const dispatcher = app.graph.providers.find(
      (node) => node.id === "provider:billing/PricingStrategy",
    )
    expect(dispatcher?.variants?.byTenant).toEqual({
      acme: "provider:billing/PricingStrategy@acme",
    })
    await app.close()
  })

  it("resolves the tenant's implementation, and the fallback for everyone else", async () => {
    const app = await Application.create(AppModule, BOOT)
    const container = app.container

    const acme = container.createTenantScope("acme")
    const other = container.createTenantScope("globex")

    const acmePricing = await container.resolveById<Pricing>(
      "provider:billing/PricingStrategy",
      acme,
    )
    const otherPricing = await container.resolveById<Pricing>(
      "provider:billing/PricingStrategy",
      other,
    )

    expect(acmePricing.quote(100)).toBe(80)
    expect(otherPricing.quote(100)).toBe(100)
    await app.close()
  })

  it("fails loudly when a tenant has no variant and there is no fallback", async () => {
    const STRICT = token<Pricing>("StrictPricing")
    const StrictModule = defineModule({
      name: "strict",
      providers: [tenantProvider({ provide: STRICT, byTenant: { acme: NegotiatedPricing } })],
      exports: [STRICT],
    })

    const app = await Application.create(StrictModule, BOOT)
    const scope = app.container.createTenantScope("unknown")

    await expect(
      app.container.resolveById("provider:strict/StrictPricing", scope),
    ).rejects.toThrowError(/no implementation for tenant "unknown"/)

    await app.close()
  })
})

describe("tenant scope manager", () => {
  const buildContainer = async (): Promise<{
    container: Container
    close: () => Promise<void>
  }> => {
    @Injectable({ scope: Scope.Tenant })
    class TenantResource {}

    @Module({ providers: [TenantResource], exports: [TenantResource] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    return { container: app.container, close: () => app.close() }
  }

  it("reuses one scope per tenant and disposes it on eviction", async () => {
    const { container, close } = await buildContainer()
    const manager = new TenantScopeManager(container, { maxTenants: 2, idleTimeoutMs: 1_000 })

    const acme = createTenant("acme")
    const first = manager.acquire(acme)
    const second = manager.acquire(acme)

    expect(first.scope).toBe(second.scope)
    first.release()
    second.release()

    expect(await manager.evict("acme")).toBe(true)
    expect(manager.stats().warm).toBe(0)

    await manager.close()
    await close()
  })

  it("never evicts a scope that is still in use", async () => {
    const { container, close } = await buildContainer()
    const manager = new TenantScopeManager(container, { maxTenants: 1, idleTimeoutMs: 1 })

    const busy = manager.acquire(createTenant("busy"))
    manager.acquire(createTenant("other")).release()

    await manager.sweep()

    expect(manager.stats().warm).toBeGreaterThanOrEqual(1)
    expect(await manager.evict("busy")).toBe(false)
    expect(manager.stats().warm).toBeGreaterThanOrEqual(1)

    busy.release()
    expect(manager.stats().warm).toBe(0)
    expect(await manager.evict("busy")).toBe(false)

    await manager.close()
    await close()
  })

  it("releases the lease when the body throws", async () => {
    const { container, close } = await buildContainer()
    const manager = new TenantScopeManager(container, {})

    await expect(
      manager.withTenant(createTenant("acme"), async () => {
        throw new Error("boom")
      }),
    ).rejects.toThrowError("boom")

    expect(manager.stats().inUse).toBe(0)

    await manager.close()
    await close()
  })

  it("trims to the size budget, oldest idle tenant first", async () => {
    const { container, close } = await buildContainer()
    const manager = new TenantScopeManager(container, { maxTenants: 2 })

    for (const id of ["a", "b", "c"]) {
      manager.acquire(createTenant(id)).release()
      await manager.sweep()
    }

    expect(manager.stats().warm).toBeLessThanOrEqual(2)
    expect(manager.stats().evictions).toBeGreaterThan(0)

    await manager.close()
    await close()
  })

  it("refuses to hand out scopes after close", async () => {
    const { container, close } = await buildContainer()
    const manager = new TenantScopeManager(container, {})
    await manager.close()

    expect(() => manager.acquire(createTenant("acme"))).toThrowError(/closed/)
    await close()
  })
})

describe("TenancyModule", () => {
  it("wires the registry, resolver and scope manager", async () => {
    @Module({
      imports: [
        TenancyModule.forRoot({
          registry: [createTenant("acme", { metadata: { plan: "enterprise" } })],
          resolver: headersResolver(["x-tenant-id"]),
          scopes: { maxTenants: 10 },
        }),
      ],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const manager = await app.resolve(TenantScopeManager)

    expect(manager).toBeInstanceOf(TenantScopeManager)
    expect(manager.stats().maxTenants).toBe(10)

    await app.close()
  })

  it("disposes tenant scopes on application shutdown", async () => {
    const dispose = vi.fn()

    @Injectable({ scope: Scope.Tenant })
    class Pool {
      dispose = dispose
    }

    @Module({
      imports: [
        TenancyModule.forRoot({
          registry: [createTenant("acme")],
          resolver: headersResolver(["x-tenant-id"]),
        }),
      ],
      providers: [Pool],
      exports: [Pool],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const manager = await app.resolve(TenantScopeManager)

    await manager.withTenant(createTenant("acme"), async (scope) => {
      await app.container.resolveById("provider:app/Pool", scope)
    })

    await app.close()
    expect(dispose).toHaveBeenCalledOnce()
  })
})
