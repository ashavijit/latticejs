import { describe, expect, it } from "vitest"
import {
  Application,
  defineModule,
  defineService,
  Injectable,
  LatticeError,
  Module,
  Scope,
  token,
} from "../src/index.js"

const BOOT = { silent: true, shutdownHooks: false } as const

describe("provider forms", () => {
  it("resolves a class with static deps", async () => {
    @Injectable()
    class Repository {
      find(): string {
        return "row"
      }
    }

    @Injectable()
    class Service {
      static deps = [Repository]
      constructor(private readonly repo: Repository) {}
      run(): string {
        return this.repo.find()
      }
    }

    @Module({ providers: [Repository, Service], exports: [Service] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect((await app.resolve(Service)).run()).toBe("row")
    await app.close()
  })

  it("resolves a class with decorator-declared deps", async () => {
    @Injectable()
    class Repository {}

    @Injectable({ deps: [Repository] })
    class Service {
      constructor(readonly repo: Repository) {}
    }

    @Module({ providers: [Repository, Service], exports: [Service] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect((await app.resolve(Service)).repo).toBeInstanceOf(Repository)
    await app.close()
  })

  it("rejects a class that declares deps twice", async () => {
    @Injectable({ deps: [] })
    class Broken {
      static deps = []
    }

    @Module({ providers: [Broken] })
    class AppModule {}

    await expect(Application.create(AppModule, BOOT)).rejects.toThrowError(
      /declares constructor dependencies twice/,
    )
  })

  it("supports value, factory, class and alias providers", async () => {
    const URL_TOKEN = token<string>("DATABASE_URL")
    const PORT = token<number>("PORT")

    interface Store {
      readonly kind: string
    }
    const STORE = token<Store>("Store")

    @Injectable()
    class MemoryStore implements Store {
      readonly kind = "memory"
    }

    const ALIAS = token<Store>("StoreAlias")

    @Module({
      providers: [
        { provide: URL_TOKEN, useValue: "postgres://localhost" },
        { provide: PORT, inject: [URL_TOKEN], useFactory: (url: string) => url.length },
        { provide: STORE, useClass: MemoryStore },
        { provide: ALIAS, useExisting: STORE },
      ],
      exports: [URL_TOKEN, PORT, STORE, ALIAS],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect(await app.resolve(URL_TOKEN)).toBe("postgres://localhost")
    expect(await app.resolve(PORT)).toBe("postgres://localhost".length)
    expect((await app.resolve(STORE)).kind).toBe("memory")
    expect(await app.resolve(ALIAS)).toBe(await app.resolve(STORE))
    await app.close()
  })

  it("selects a conditional provider by environment", async () => {
    interface Gateway {
      readonly name: string
    }
    const GATEWAY = token<Gateway>("PaymentGateway")

    @Injectable()
    class Stripe implements Gateway {
      readonly name = "stripe"
    }

    @Injectable()
    class Razorpay implements Gateway {
      readonly name = "razorpay"
    }

    const build = async (selected: string | undefined) => {
      @Module({
        providers: [
          {
            provide: GATEWAY,
            when: () => selected,
            cases: { stripe: Stripe, razorpay: Razorpay },
            fallback: Stripe,
          },
        ],
        exports: [GATEWAY],
      })
      class AppModule {}

      const app = await Application.create(AppModule, BOOT)
      const gateway = await app.resolve(GATEWAY)
      await app.close()
      return gateway.name
    }

    expect(await build("razorpay")).toBe("razorpay")
    expect(await build("stripe")).toBe("stripe")
    expect(await build(undefined)).toBe("stripe")
  })

  it("caches singletons and never caches transients", async () => {
    @Injectable()
    class Once {}

    @Injectable({ scope: Scope.Transient })
    class Always {}

    @Module({ providers: [Once, Always], exports: [Once, Always] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect(await app.resolve(Once)).toBe(await app.resolve(Once))
    expect(await app.resolve(Always)).not.toBe(await app.resolve(Always))
    await app.close()
  })
})

describe("declarative services", () => {
  it("resolves defineService factories with typed injection", async () => {
    const Repository = defineService({
      name: "Repository",
      factory: () => ({ findById: (id: string) => ({ id }) }),
    })

    const Service = defineService({
      name: "Service",
      inject: [Repository],
      factory: (repo) => ({ get: (id: string) => repo.findById(id) }),
    })

    const AppModule = defineModule({
      name: "app",
      providers: [Repository, Service],
      exports: [Service],
    })

    const app = await Application.create(AppModule, BOOT)
    expect((await app.resolve(Service)).get("42")).toEqual({ id: "42" })
    await app.close()
  })

  it("awaits async factories exactly once under concurrent resolution", async () => {
    let calls = 0

    const Slow = defineService({
      name: "Slow",
      factory: async () => {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 5))
        return { ready: true }
      },
    })

    const AppModule = defineModule({ name: "app", providers: [Slow], exports: [Slow] })
    const app = await Application.create(AppModule, BOOT)

    const [a, b] = await Promise.all([app.resolve(Slow), app.resolve(Slow)])
    expect(a).toBe(b)
    expect(calls).toBe(1)
    await app.close()
  })
})

describe("module visibility", () => {
  it("hides providers that are not exported", async () => {
    @Injectable()
    class Internal {}

    @Module({ providers: [Internal] })
    class FeatureModule {}

    @Module({ imports: [FeatureModule] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await expect(app.resolve(Internal)).rejects.toBeInstanceOf(LatticeError)
    await app.close()
  })

  it("names the owning module when a boundary is crossed", async () => {
    @Injectable()
    class Hidden {}

    @Injectable()
    class Consumer {
      static deps = [Hidden]
      constructor(readonly hidden: Hidden) {}
    }

    @Module({ providers: [Hidden], name: "feature" })
    class FeatureModule {}

    @Module({ imports: [FeatureModule], providers: [Consumer] })
    class AppModule {}

    await expect(Application.create(AppModule, BOOT)).rejects.toThrowError(
      /not visible from module "app"/,
    )
  })

  it("makes global module exports visible without an import", async () => {
    const VALUE = token<string>("GlobalValue")

    const GlobalModule = defineModule({
      name: "globals",
      global: true,
      providers: [{ provide: VALUE, useValue: "shared" }],
      exports: [VALUE],
    })

    @Injectable()
    class Consumer {
      static deps = [VALUE]
      constructor(readonly value: string) {}
    }

    @Module({ imports: [GlobalModule], providers: [Consumer], exports: [Consumer] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect((await app.resolve(Consumer)).value).toBe("shared")
    await app.close()
  })
})
