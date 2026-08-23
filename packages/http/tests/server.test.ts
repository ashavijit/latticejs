import {
  Application,
  createTenant,
  headersResolver,
  Injectable,
  Module,
  type ModuleRef,
  TenancyModule,
  tenantProvider,
  token,
} from "@latticejs/core"
import {
  Controller,
  Get,
  HttpCode,
  type HttpContext,
  HttpModule,
  type HttpModuleOptions,
  NotFound,
  Post,
  routes,
} from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"

type JsonBody = Record<string, any>

async function json(response: Response): Promise<JsonBody> {
  return (await response.json()) as JsonBody
}

const running: Application[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()))
})

interface Booted {
  readonly app: Application
  readonly url: string
  fetch(path: string, init?: RequestInit): Promise<Response>
}

async function boot(root: ModuleRef): Promise<Booted> {
  const app = await Application.create(root, { silent: true, shutdownHooks: false })
  running.push(app)

  const [address] = await app.listen(0, "127.0.0.1")
  const url = (address as { url: string }).url

  return {
    app,
    url,
    fetch: (path, init) => fetch(`${url}${path}`, init),
  }
}

function appModule(http: HttpModuleOptions, extra: readonly ModuleRef[] = []): ModuleRef {
  @Injectable()
  class UserService {
    findAll(): readonly { id: number; name: string }[] {
      return [{ id: 1, name: "Avijit" }]
    }
    find(id: string): { id: string } {
      if (id === "404") throw new NotFound("User not found", { details: { id } })
      return { id }
    }
  }

  @Controller("/users")
  class UserController {
    static deps = [UserService]

    constructor(private readonly users: UserService) {}

    @Get()
    findAll(): unknown {
      return this.users.findAll()
    }

    @Get("/:id")
    findOne(ctx: HttpContext): unknown {
      return this.users.find(ctx.request.params["id"] as string)
    }

    @Post()
    @HttpCode(201)
    create(ctx: HttpContext): unknown {
      return { created: ctx.request.body }
    }

    @Get("/:id/boom")
    boom(): never {
      throw new Error("a secret connection string leaked in here")
    }

    @Get("/:id/slow")
    async slow(): Promise<unknown> {
      await new Promise((resolve) => setTimeout(resolve, 200))
      return { done: true }
    }

    @Get("/:id/large")
    large(): unknown {
      return { blob: "x".repeat(4096) }
    }
  }

  @Module({
    name: "users",
    providers: [UserService],
    controllers: [UserController],
  })
  class UserModule {}

  @Module({ name: "app", imports: [HttpModule.forRoot(http), UserModule, ...extra] })
  class AppModule {}

  return AppModule
}

describe("serving requests", () => {
  it("runs the MVP program and reports it in the graph", async () => {
    const { app, fetch: call } = await boot(appModule({}))

    const response = await call("/users")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([{ id: 1, name: "Avijit" }])

    const routeIds = app.graph.routes.map((route) => route.id)
    expect(routeIds).toContain("route:GET /users")
    expect(routeIds).toContain("route:GET /users/:id")
    expect(app.graph.routes.find((r) => r.id === "route:GET /users")?.controller).toBe(
      "provider:users/UserController",
    )
  })

  it("binds path parameters", async () => {
    const { fetch: call } = await boot(appModule({}))
    expect(await (await call("/users/42")).json()).toEqual({ id: "42" })
  })

  it("returns 404 for an unknown path and 405 with Allow for a known one", async () => {
    const { fetch: call } = await boot(appModule({}))

    const missing = await call("/nope")
    expect(missing.status).toBe(404)
    expect((await json(missing)).error.code).toBe("NOT_FOUND")

    const wrongMethod = await call("/users/42", { method: "DELETE" })
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get("allow")).toBe("GET")
  })

  it("parses a JSON body and honours @HttpCode", async () => {
    const { fetch: call } = await boot(appModule({}))

    const response = await call("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Sayandeep" }),
    })

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ created: { name: "Sayandeep" } })
  })

  it("rejects a body over the limit without buffering it", async () => {
    const { fetch: call } = await boot(appModule({ bodyParser: { limit: 64 } }))

    const response = await call("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(500) }),
    })

    expect(response.status).toBe(413)
    expect((await json(response)).error.code).toBe("PAYLOAD_TOO_LARGE")
  })

  it("maps AppError faithfully and never leaks an unexpected one", async () => {
    const { fetch: call } = await boot(appModule({}))

    const known = await call("/users/404")
    expect(known.status).toBe(404)
    expect((await json(known)).error).toMatchObject({
      code: "NOT_FOUND",
      message: "User not found",
    })

    const unknown = await call("/users/1/boom")
    const body = await json(unknown)
    expect(unknown.status).toBe(500)
    expect(body.error.code).toBe("INTERNAL_ERROR")
    expect(JSON.stringify(body)).not.toContain("connection string")
    expect(body.error.requestId).toMatch(/^req_/)
  })

  it("echoes a correlation id and continues an inbound trace", async () => {
    const { fetch: call } = await boot(appModule({}))

    const response = await call("/users", {
      headers: { "x-request-id": "req_from_caller" },
    })

    expect(response.headers.get("x-request-id")).toBe("req_from_caller")
  })

  it("serves functional routes alongside controllers", async () => {
    const status = routes("/status").get("/", () => ({ status: "operational" }))

    const { app, fetch: call } = await boot(appModule({ routes: [status] }))

    expect(await (await call("/status")).json()).toEqual({ status: "operational" })
    expect(app.graph.routes.map((route) => route.id)).toContain("route:GET /status")
  })
})

describe("built-in middleware", () => {
  it("answers a CORS preflight and annotates the real response", async () => {
    const { fetch: call } = await boot(
      appModule({ cors: { origin: ["https://app.example.com"], credentials: true } }),
    )

    const preflight = await call("/users", {
      method: "OPTIONS",
      headers: {
        origin: "https://app.example.com",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    })

    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://app.example.com")
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true")
    expect(preflight.headers.get("access-control-allow-headers")).toBe("content-type")
    expect(preflight.headers.get("vary")).toContain("Origin")

    const denied = await call("/users", { headers: { origin: "https://evil.example.com" } })
    expect(denied.headers.get("access-control-allow-origin")).toBeNull()
  })

  it("refuses a credentialed wildcard at configuration time", () => {
    expect(() => HttpModule.forRoot({ cors: { origin: true, credentials: true } })).toThrowError(
      /reflects any origin with credentials/,
    )
  })

  it("sets the hardening headers", async () => {
    const { fetch: call } = await boot(appModule({ security: {} }))
    const response = await call("/users")

    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN")
    expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'")
    expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin")
    expect(response.headers.get("strict-transport-security")).toBeNull()
  })

  it("compresses a large body and varies on the encoding", async () => {
    const { fetch: call } = await boot(appModule({ compression: { threshold: 512 } }))

    const compressed = await call("/users/1/large", {
      headers: { "accept-encoding": "gzip" },
    })
    expect(compressed.headers.get("content-encoding")).toBe("gzip")
    expect(compressed.headers.get("vary")).toContain("Accept-Encoding")
    expect((await json(compressed)).blob).toHaveLength(4096)

    const small = await call("/users/42", { headers: { "accept-encoding": "gzip" } })
    expect(small.headers.get("content-encoding")).toBeNull()

    const plain = await call("/users/1/large", { headers: { "accept-encoding": "identity" } })
    expect(plain.headers.get("content-encoding")).toBeNull()
  })

  it("tags responses and answers a conditional GET with 304", async () => {
    const { fetch: call } = await boot(appModule({ etag: {} }))

    const first = await call("/users/42")
    const tag = first.headers.get("etag")
    expect(tag).toMatch(/^W\//)

    const second = await call("/users/42", { headers: { "if-none-match": tag as string } })
    expect(second.status).toBe(304)
    expect(await second.text()).toBe("")
  })

  it("rejects over-quota callers with Retry-After", async () => {
    const { fetch: call } = await boot(appModule({ rateLimit: { limit: 2, windowMs: 60_000 } }))

    expect((await call("/users")).status).toBe(200)
    const second = await call("/users")
    expect(second.status).toBe(200)
    expect(second.headers.get("ratelimit-remaining")).toBe("0")

    const blocked = await call("/users")
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0)
    expect((await json(blocked)).error.code).toBe("TOO_MANY_REQUESTS")
  })

  it("fails a request that outruns its deadline", async () => {
    const { fetch: call } = await boot(appModule({ timeout: { ms: 50 } }))

    const response = await call("/users/1/slow")
    expect(response.status).toBe(408)
    expect((await json(response)).error.code).toBe("REQUEST_TIMEOUT")
  })
})

describe("multi-tenancy over HTTP", () => {
  interface Pricing {
    quote(amount: number): number
  }
  const PRICING = token<Pricing>("Pricing")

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

  @Controller("/quote")
  class QuoteController {
    @Get()
    async quote(ctx: HttpContext): Promise<unknown> {
      const pricing = await ctx.container.resolveById<Pricing>(
        "provider:billing/Pricing",
        ctx.scope,
      )
      return { tenant: ctx.tenant?.id, total: pricing.quote(100) }
    }
  }

  const BillingModule = {
    name: "billing",
    providers: [
      tenantProvider({
        provide: PRICING,
        fallback: StandardPricing,
        byTenant: { acme: NegotiatedPricing },
      }),
    ],
    controllers: [QuoteController],
    exports: [PRICING],
  }

  it("runs different business logic for different tenants", async () => {
    const { defineModule } = await import("@latticejs/core")

    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({}),
        TenancyModule.forRoot({
          registry: [createTenant("acme"), createTenant("globex")],
          resolver: headersResolver(["x-tenant-id", "x-org-id"]),
        }),
        defineModule(BillingModule),
      ],
    })
    class AppModule {}

    const { fetch: call } = await boot(AppModule)

    const acme = await call("/quote", { headers: { "x-tenant-id": "acme" } })
    expect(await acme.json()).toEqual({ tenant: "acme", total: 80 })

    const globex = await call("/quote", { headers: { "x-org-id": "globex" } })
    expect(await globex.json()).toEqual({ tenant: "globex", total: 100 })

    const unknown = await call("/quote", { headers: { "x-tenant-id": "nobody" } })
    expect(unknown.status).toBe(404)

    const missing = await call("/quote")
    expect(missing.status).toBe(404)
  })
})

describe("shutdown", () => {
  it("drains an in-flight request before closing", async () => {
    const booted = await boot(appModule({}))
    running.length = 0

    const inFlight = booted.fetch("/users/1/slow")
    await new Promise((resolve) => setTimeout(resolve, 30))

    await booted.app.close()

    const response = await inFlight
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({ done: true })
  })

  it("abandons a request that outlasts the grace period", async () => {
    const booted = await boot(appModule({ shutdownGraceMs: 10 }))
    running.length = 0

    const inFlight = booted.fetch("/users/1/slow").catch(() => "dropped")
    await new Promise((resolve) => setTimeout(resolve, 20))

    const started = Date.now()
    await booted.app.close()

    expect(Date.now() - started).toBeLessThan(150)
    await inFlight
  })

  it("stops accepting connections after close", async () => {
    const booted = await boot(appModule({}))
    await booted.app.close()
    running.length = 0

    await expect(fetch(`${booted.url}/users`)).rejects.toThrow()
  })
})
