import { Application, Injectable, Module, type ModuleRef } from "@latticejs/core"
import { array, dto, email, enums, integer, string, uuid } from "@latticejs/data"
import {
  Contract,
  type ContractContext,
  Controller,
  Get,
  HttpModule,
  Post,
  routes,
} from "@latticejs/http"
import { afterEach, describe, expect, expectTypeOf, it } from "vitest"

const running: Application[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()))
})

const CreateUser = dto(
  {
    name: string().min(2),
    email: email(),
    age: integer().min(0).optional(),
    role: enums(["admin", "user"]).default("user"),
  },
  { name: "CreateUser" },
)

const UserResponse = dto(
  { id: uuid(), name: string(), email: email(), tags: array(string()) },
  { name: "User" },
)

const UserParams = dto({ id: uuid() }, { name: "UserParams" })

const STORED = {
  id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  name: "Avijit",
  email: "avijit@example.com",
  tags: ["staff"],
  passwordHash: "$2b$10$secret",
}

async function boot(root: ModuleRef) {
  const app = await Application.create(root, { silent: true, shutdownHooks: false })
  running.push(app)
  const [address] = await app.listen(0, "127.0.0.1")
  const url = (address as { url: string }).url
  return {
    app,
    call: (path: string, init?: RequestInit) => fetch(`${url}${path}`, init),
  }
}

@Injectable()
class UserService {
  create(input: { name: string; email: string; role: string }) {
    return { ...STORED, name: input.name, email: input.email }
  }
}

@Controller("/users")
class UserController {
  static deps = [UserService]

  constructor(private readonly users: UserService) {}

  @Post()
  @Contract({ body: CreateUser, response: UserResponse })
  create(ctx: ContractContext<{ body: typeof CreateUser }>): unknown {
    expectTypeOf(ctx.request.body.name).toEqualTypeOf<string>()
    expectTypeOf(ctx.request.body.age).toEqualTypeOf<number | undefined>()
    return this.users.create(ctx.request.body)
  }

  @Get("/:id")
  @Contract({ params: UserParams, response: UserResponse })
  findOne(ctx: ContractContext<{ params: typeof UserParams }>): unknown {
    expectTypeOf(ctx.request.params.id).toEqualTypeOf<string>()
    return { ...STORED, id: ctx.request.params.id }
  }
}

@Module({ name: "users", providers: [UserService], controllers: [UserController] })
class UserModule {}

@Module({ name: "app", imports: [HttpModule.forRoot({}), UserModule] })
class AppModule {}

describe("request validation", () => {
  it("accepts a valid body and applies contract defaults", async () => {
    const { call } = await boot(AppModule)

    const response = await call("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Sayandeep", email: "Sayandeep@Example.com" }),
    })

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      name: "Sayandeep",
      email: "sayandeep@example.com",
    })
  })

  it("reports every invalid field in one 422, with source-prefixed paths", async () => {
    const { call } = await boot(AppModule)

    const response = await call("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "a", email: "nope", age: -1 }),
    })

    expect(response.status).toBe(422)

    const body = (await response.json()) as {
      error: { code: string; details: { issues: { path: string; code: string }[] } }
    }

    expect(body.error.code).toBe("VALIDATION_FAILED")
    expect(body.error.details.issues.map((issue) => issue.path)).toEqual([
      "body.name",
      "body.email",
      "body.age",
    ])
    expect(body.error.details.issues[0]?.code).toBe("too_small")
  })

  it("validates path parameters", async () => {
    const { call } = await boot(AppModule)

    expect((await call(`/users/${STORED.id}`)).status).toBe(200)

    const bad = await call("/users/not-a-uuid")
    expect(bad.status).toBe(422)
    expect(
      ((await bad.json()) as { error: { details: { issues: { path: string }[] } } }).error.details
        .issues[0]?.path,
    ).toBe("params.id")
  })

  it("strips fields the response contract does not declare", async () => {
    const { call } = await boot(AppModule)

    const body = (await (await call(`/users/${STORED.id}`)).json()) as Record<string, unknown>

    expect(body).toHaveProperty("email")
    expect(body).not.toHaveProperty("passwordHash")
  })
})

describe("contracts in the graph", () => {
  it("records contract names on the route nodes", async () => {
    const { app } = await boot(AppModule)

    const create = app.graph.routes.find((route) => route.id === "route:POST /users")
    const findOne = app.graph.routes.find((route) => route.id === "route:GET /users/:id")

    expect(create?.contracts).toEqual({ body: "CreateUser", response: "User" })
    expect(findOne?.contracts).toEqual({ params: "UserParams", response: "User" })
  })

  it("emits an OpenAPI-ready schema for each contract", () => {
    const schema = CreateUser.openapi()

    expect(schema.title).toBe("CreateUser")
    expect(schema.required).toEqual(["name", "email"])
    expect(schema.properties?.email).toMatchObject({ type: "string", format: "email" })
  })
})

describe("functional routes infer their contract", () => {
  it("types the handler context from the contract and validates", async () => {
    const api = routes("/api").post(
      "/users",
      { body: CreateUser, response: UserResponse },
      (ctx) => {
        expectTypeOf(ctx.request.body.name).toEqualTypeOf<string>()
        expectTypeOf(ctx.request.body.role).toEqualTypeOf<"admin" | "user">()
        return { ...STORED, name: ctx.request.body.name }
      },
    )

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class FunctionalModule {}

    const { app, call } = await boot(FunctionalModule)

    const ok = await call("/api/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Avijit", email: "a@example.com" }),
    })
    expect(ok.status).toBe(201)
    expect(await ok.json()).not.toHaveProperty("passwordHash")

    const bad = await call("/api/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "" }),
    })
    expect(bad.status).toBe(422)

    expect(
      app.graph.routes.find((route) => route.id === "route:POST /api/users")?.contracts,
    ).toEqual({ body: "CreateUser", response: "User" })
  })

  it("still accepts a contract-free handler", async () => {
    const api = routes("/ping").get("/", () => ({ ok: true }))

    @Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api] })] })
    class PingModule {}

    const { call } = await boot(PingModule)
    expect(await (await call("/ping")).json()).toEqual({ ok: true })
  })
})
