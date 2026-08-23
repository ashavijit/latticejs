import { Injectable, Module, token } from "@latticejs/core"
import { dto, integer, string, uuid } from "@latticejs/data"
import {
  Contract,
  type ContractContext,
  Controller,
  createTestServer,
  Get,
  HttpModule,
  type OpenApiDocument,
  openApiDocument,
  Post,
  type TestServer,
} from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

async function serve(root: Parameters<typeof createTestServer>[0], options = {}) {
  const server = await createTestServer(root, options)
  servers.push(server)
  return server
}

const HEALTHY = token<{ onHealthCheck(): boolean }>("HealthyDep")
const FLAKY = token<{ onHealthCheck(): boolean }>("FlakyDep")

describe("health probes", () => {
  it("serves live, ready and the full report", async () => {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({})],
      providers: [{ provide: HEALTHY, useValue: { onHealthCheck: () => true } }],
      exports: [HEALTHY],
    })
    class AppModule {}

    const server = await serve(AppModule)

    expect(await (await server.fetch("/health/live")).json()).toEqual({ status: "live" })

    const ready = await server.fetch("/health/ready")
    expect(ready.status).toBe(200)

    const full = await server.fetch("/health")
    expect(full.status).toBe(200)
    expect(await full.json()).toEqual({ status: "healthy", checks: { HealthyDep: "healthy" } })
  })

  it("reports 503 with the failing check named", async () => {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({})],
      providers: [
        { provide: HEALTHY, useValue: { onHealthCheck: () => true } },
        { provide: FLAKY, useValue: { onHealthCheck: () => false } },
      ],
      exports: [HEALTHY, FLAKY],
    })
    class AppModule {}

    const server = await serve(AppModule)
    const response = await server.fetch("/health")

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      status: "unhealthy",
      checks: { HealthyDep: "healthy", FlakyDep: "unhealthy" },
    })
  })

  it("times out a hanging check instead of hanging the probe", async () => {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ health: { timeoutMs: 50 } })],
      providers: [
        {
          provide: HEALTHY,
          useValue: {
            onHealthCheck: () =>
              new Promise<boolean>(() => {
                /* never settles — the probe must time it out */
              }),
          },
        },
      ],
      exports: [HEALTHY],
    })
    class AppModule {}

    const server = await serve(AppModule)
    const response = await server.fetch("/health")

    expect(response.status).toBe(503)
    expect(((await response.json()) as { checks: Record<string, string> }).checks).toEqual({
      HealthyDep: "timeout",
    })
  })

  it("flips readiness to 503 once shutdown begins", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({ shutdownGraceMs: 300 })] })
    class AppModule {}

    const server = await serve(AppModule)
    expect((await server.fetch("/health/ready")).status).toBe(200)

    const closing = server.app.close()
    await new Promise((resolve) => setTimeout(resolve, 30))

    const draining = await server.fetch("/health/ready").catch(() => undefined)
    if (draining !== undefined) {
      expect(draining.status).toBe(503)
      expect(((await draining.json()) as { status: string }).status).toBe("shutting-down")
    }

    await closing
    servers.length = 0
  })

  it("can be disabled", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({ health: false })] })
    class AppModule {}

    const server = await serve(AppModule)
    expect((await server.fetch("/health")).status).toBe(404)
  })
})

const CreateOrder = dto(
  { customerId: uuid(), quantity: integer().min(1), note: string().optional() },
  { name: "CreateOrder" },
)
const OrderParams = dto({ id: uuid() }, { name: "OrderParams" })
const Order = dto({ id: uuid(), quantity: integer() }, { name: "Order" })

@Injectable()
class OrderService {
  get(id: string) {
    return { id, quantity: 2 }
  }
}

@Controller("/orders")
class OrderController {
  static deps = [OrderService]

  constructor(private readonly orders: OrderService) {}

  @Get("/:id")
  @Contract({ params: OrderParams, response: Order })
  find(ctx: ContractContext<{ params: typeof OrderParams }>): unknown {
    return this.orders.get(ctx.request.params.id)
  }

  @Post()
  @Contract({ body: CreateOrder, response: Order })
  create(ctx: ContractContext<{ body: typeof CreateOrder }>): unknown {
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", quantity: ctx.request.body.quantity }
  }
}

@Module({ name: "orders", providers: [OrderService], controllers: [OrderController] })
class OrdersModule {}

describe("OpenAPI document", () => {
  it("assembles paths, parameters, bodies and components from the contracts", async () => {
    @Module({
      name: "app",
      imports: [
        HttpModule.forRoot({ openapi: { info: { title: "Orders", version: "1.2.3" } } }),
        OrdersModule,
      ],
    })
    class AppModule {}

    const server = await serve(AppModule)
    const document = openApiDocument(server.app.graph) as OpenApiDocument

    expect(document.openapi).toBe("3.1.0")
    expect(document.info).toMatchObject({ title: "Orders", version: "1.2.3" })

    const byId = document.paths["/orders/{id}"]?.["get"] as {
      parameters: { name: string; in: string; required: boolean }[]
      responses: Record<string, unknown>
    }
    expect(byId.parameters).toEqual([
      {
        name: "id",
        in: "path",
        required: true,
        schema: expect.objectContaining({ type: "string" }),
      },
    ])
    expect(byId.responses["422"]).toBeDefined()

    const post = document.paths["/orders"]?.["post"] as {
      requestBody: { content: { "application/json": { schema: { $ref: string } } } }
    }
    expect(post.requestBody.content["application/json"].schema.$ref).toBe(
      "#/components/schemas/CreateOrder",
    )

    // Params dtos decompose into inline path parameters — they are not body schemas and
    // correctly do not appear as components.
    expect(Object.keys(document.components.schemas).sort()).toEqual([
      "CreateOrder",
      "Error",
      "Order",
    ])
    expect(document.components.schemas["CreateOrder"]?.required).toEqual(["customerId", "quantity"])
  })

  it("serves the document over http when opted in, excluding framework routes", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({ openapi: {} }), OrdersModule] })
    class AppModule {}

    const server = await serve(AppModule)
    const response = await server.fetch("/openapi.json")

    expect(response.status).toBe(200)
    const document = (await response.json()) as OpenApiDocument

    expect(Object.keys(document.paths).sort()).toEqual(["/orders", "/orders/{id}"])
    expect(document.paths["/health"]).toBeUndefined()
    expect(document.paths["/openapi.json"]).toBeUndefined()
  })

  it("does not serve the document unless configured", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({}), OrdersModule] })
    class AppModule {}

    const server = await serve(AppModule)
    expect((await server.fetch("/openapi.json")).status).toBe(404)
  })
})

describe("testing kit", () => {
  it("overrides a provider by token without touching the graph", async () => {
    @Module({
      name: "app",
      imports: [HttpModule.forRoot({})],
      controllers: [],
      providers: [OrderService],
    })
    class Base {}

    @Module({ name: "root", imports: [Base, OrdersModule] })
    class AppModule {}

    const server = await serve(AppModule, {
      overrides: [
        { provide: OrderService, useValue: { get: (id: string) => ({ id, quantity: 99 }) } },
      ],
    })

    const body = (await (
      await server.fetch("/orders/3f2504e0-4f89-41d3-9a0c-0305e82c3301")
    ).json()) as { quantity: number }

    expect(body.quantity).toBe(99)
  })

  it("rejects an override that declares dependencies", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({})], providers: [OrderService] })
    class AppModule {}

    await expect(
      serve(AppModule, {
        overrides: [
          {
            provide: OrderService,
            inject: [token("Nope")],
            useFactory: () => ({}),
          },
        ],
      }),
    ).rejects.toThrowError(/cannot do/)
  })
})
