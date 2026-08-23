import { describe, expect, it, vi } from "vitest"
import {
  Application,
  defineConfig,
  env,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
  Scope,
  token,
} from "../src/index.js"

const BOOT = { silent: true, shutdownHooks: false } as const

describe("lifecycle", () => {
  it("runs startup hooks in order and shutdown hooks in reverse", async () => {
    const calls: string[] = []

    @Injectable()
    class Database implements OnModuleInit, OnModuleDestroy {
      onModuleInit(): void {
        calls.push("db:init")
      }
      onModuleDestroy(): void {
        calls.push("db:destroy")
      }
    }

    @Injectable()
    class Service implements OnModuleInit, OnModuleDestroy, OnApplicationBootstrap {
      static deps = [Database]
      constructor(readonly db: Database) {}
      onModuleInit(): void {
        calls.push("service:init")
      }
      onApplicationBootstrap(): void {
        calls.push("service:bootstrap")
      }
      onModuleDestroy(): void {
        calls.push("service:destroy")
      }
    }

    @Module({ providers: [Database, Service], exports: [Service] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await app.close()

    expect(calls).toEqual([
      "db:init",
      "service:init",
      "service:bootstrap",
      "service:destroy",
      "db:destroy",
    ])
  })

  it("fails bootstrap when a startup hook throws, naming the provider and hook", async () => {
    @Injectable()
    class Broken implements OnModuleInit {
      onModuleInit(): void {
        throw new Error("connection refused")
      }
    }

    @Module({ providers: [Broken], exports: [Broken] })
    class AppModule {}

    await expect(Application.create(AppModule, BOOT)).rejects.toThrowError(
      /Broken\.onModuleInit\(\) failed: connection refused/,
    )
  })

  it("keeps shutting down when a teardown hook throws", async () => {
    const survived = vi.fn()

    @Injectable()
    class Broken implements OnModuleDestroy {
      onModuleDestroy(): void {
        throw new Error("teardown exploded")
      }
    }

    @Injectable()
    class Healthy implements OnApplicationShutdown {
      onApplicationShutdown = survived
    }

    @Module({ providers: [Broken, Healthy], exports: [Broken, Healthy] })
    class AppModule {}

    const app = await Application.create(AppModule, { ...BOOT, logger: silentLogger() })
    await expect(app.close()).resolves.toBeUndefined()
    expect(survived).toHaveBeenCalledOnce()
  })

  it("closes idempotently", async () => {
    @Module({})
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await app.close()
    await expect(app.close()).resolves.toBeUndefined()
  })

  it("disposes request-scoped instances when the scope closes", async () => {
    const dispose = vi.fn()

    @Injectable({ scope: Scope.Request })
    class PerRequest {
      dispose = dispose
    }

    @Module({ providers: [PerRequest], exports: [PerRequest] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const scope = app.container.createRequestScope()

    await app.container.resolveById("provider:app/PerRequest", scope)
    await app.container.closeScope(scope)

    expect(dispose).toHaveBeenCalledOnce()
    await app.close()
  })

  it("refuses to resolve a request-scoped provider outside a request", async () => {
    @Injectable({ scope: Scope.Request })
    class PerRequest {}

    @Module({ providers: [PerRequest], exports: [PerRequest] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await expect(app.resolve(PerRequest)).rejects.toThrowError(
      /resolved outside an active request scope/,
    )
    await app.close()
  })

  it("refuses to listen without a transport and says what to install", async () => {
    @Module({})
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await expect(app.listen(0)).rejects.toMatchObject({
      fix: expect.stringContaining("@latticejs/http"),
    })
    await app.close()
  })
})

describe("configuration", () => {
  const shape = defineConfig({
    database: {
      url: env.url("DATABASE_URL").secret(),
      poolSize: env.number("DB_POOL_SIZE").default(10),
    },
    port: env.port("PORT").default(3000),
    logLevel: env.enum("LOG_LEVEL", ["debug", "info", "warn"]).default("info"),
    optionalFlag: env.boolean("FEATURE_X").optional(),
  })

  it("reads, coerces and defaults every declared variable", () => {
    const config = shape.load({
      source: { DATABASE_URL: "postgres://db:5432/app", PORT: "8080", FEATURE_X: "yes" },
    })

    expect(config.database.url).toBe("postgres://db:5432/app")
    expect(config.database.poolSize).toBe(10)
    expect(config.port).toBe(8080)
    expect(config.logLevel).toBe("info")
    expect(config.optionalFlag).toBe(true)
  })

  it("reports every problem at once rather than the first", () => {
    expect(() => shape.load({ source: { PORT: "not-a-port", LOG_LEVEL: "silly" } })).toThrowError(
      /3 problems/,
    )
  })

  it("names the variable, the path and what was wrong", () => {
    try {
      shape.load({ source: { DATABASE_URL: "not a url" } })
      expect.unreachable("load() should have thrown")
    } catch (error) {
      expect(String(error)).toContain("DATABASE_URL (database.url) must be a valid URL")
    }
  })

  it("lists declared fields for .env generation, flagging secrets", () => {
    const fields = shape.fields()
    const url = fields.find((entry) => entry.path === "database.url")

    expect(fields.map((entry) => entry.path)).toEqual([
      "database.url",
      "database.poolSize",
      "port",
      "logLevel",
      "optionalFlag",
    ])
    expect(url?.field.isSecret).toBe(true)
  })

  it("doubles as a conditional provider selector", async () => {
    interface Gateway {
      readonly name: string
    }
    const GATEWAY = token<Gateway>("Gateway")

    @Injectable()
    class StripeGateway implements Gateway {
      readonly name = "stripe"
    }

    @Injectable()
    class RazorpayGateway implements Gateway {
      readonly name = "razorpay"
    }

    @Module({
      providers: [
        {
          provide: GATEWAY,
          when: env("LATTICE_TEST_GATEWAY"),
          cases: { stripe: StripeGateway, razorpay: RazorpayGateway },
          fallback: StripeGateway,
        },
      ],
      exports: [GATEWAY],
    })
    class AppModule {}

    process.env.LATTICE_TEST_GATEWAY = "razorpay"
    try {
      const app = await Application.create(AppModule, BOOT)
      expect((await app.resolve(GATEWAY)).name).toBe("razorpay")
      await app.close()
    } finally {
      delete process.env.LATTICE_TEST_GATEWAY
    }
  })
})

function silentLogger() {
  const noop = () => undefined
  const logger = {
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    child: () => logger,
  }
  return logger
}
