import { ExpressHttpAdapter } from "@latticejs/adapter-express"
import { Injectable, Module } from "@latticejs/core"
import { dto, string, uuid } from "@latticejs/data"
import {
  Contract,
  type ContractContext,
  Controller,
  createTestServer,
  Get,
  HttpModule,
  Post,
  type TestServer,
} from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"

const CreateUser = dto({ name: string().min(2) }, { name: "CreateUser" })
const User = dto({ id: uuid(), name: string() }, { name: "User" })

@Injectable()
class UserService {
  find(id: string) {
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: `user-${id}`, secret: "hidden" }
  }
}

@Controller("/users")
class UserController {
  static deps = [UserService]

  constructor(private readonly users: UserService) {}

  @Get("/:id")
  @Contract({ response: User })
  find(ctx: ContractContext<Record<string, never>>): unknown {
    return this.users.find((ctx.request.params as { id: string }).id)
  }

  @Post()
  @Contract({ body: CreateUser, response: User })
  create(ctx: ContractContext<{ body: typeof CreateUser }>): unknown {
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: ctx.request.body.name }
  }
}

@Module({ name: "users", providers: [UserService], controllers: [UserController] })
class UserModule {}

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

describe("the Lattice pipeline on Express", () => {
  it("runs Express middleware in front of Lattice routes, contracts, and health probes", async () => {
    const adapter = new ExpressHttpAdapter()
    adapter.app.use((_req, res, next) => {
      res.setHeader("x-express-middleware", "active")
      next()
    })

    @Module({
      name: "app",
      imports: [HttpModule.forRoot({ adapter }), UserModule],
    })
    class AppModule {}

    const server = await createTestServer(AppModule)
    servers.push(server)

    const getRes = await server.fetch("/users/42")
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get("x-express-middleware")).toBe("active")
    expect(getRes.headers.get("x-request-id")).toMatch(/^req_/)
    const userJson = (await getRes.json()) as Record<string, unknown>
    expect(userJson).toMatchObject({ name: "user-42" })
    expect(userJson).not.toHaveProperty("secret")

    const created = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Avijit" }),
    })
    expect(created.status).toBe(201)

    const bad = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "a" }),
    })
    expect(bad.status).toBe(422)

    expect((await server.fetch("/missing")).status).toBe(404)
    expect((await server.fetch("/health/live")).status).toBe(200)
  })
})
