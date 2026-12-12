import { connect as connectTcp } from "node:net"
import { FastifyHttpAdapter } from "@latticejs/adapter-fastify"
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
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: `user-${id}`, secret: "strip-me" }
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

async function serveOnFastify() {
  @Module({
    name: "app",
    imports: [HttpModule.forRoot({ adapter: new FastifyHttpAdapter() }), UserModule],
  })
  class AppModule {}

  const server = await createTestServer(AppModule)
  servers.push(server)
  return server
}

/**
 * The exact behaviours the Node-adapter suite guarantees, re-run on Fastify's server — the
 * whole point of the adapter abstraction is that nothing above it can tell the difference.
 */
describe("the Lattice pipeline on Fastify", () => {
  it("serves routes with params and correlation ids", async () => {
    const server = await serveOnFastify()

    const response = await server.fetch("/users/42")
    expect(response.status).toBe(200)
    expect(response.headers.get("x-request-id")).toMatch(/^req_/)
    expect(await response.json()).toMatchObject({ name: "user-42" })
  })

  it("validates bodies through contracts and answers a full 422", async () => {
    const server = await serveOnFastify()

    const ok = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Sayandeep" }),
    })
    expect(ok.status).toBe(201)

    const bad = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "a" }),
    })
    expect(bad.status).toBe(422)
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED")
  })

  it("strips undeclared fields via the response contract", async () => {
    const server = await serveOnFastify()
    const body = (await (await server.fetch("/users/1")).json()) as Record<string, unknown>

    expect(body).toHaveProperty("name")
    expect(body).not.toHaveProperty("secret")
  })

  it("distinguishes 404 from 405 with Allow", async () => {
    const server = await serveOnFastify()

    expect((await server.fetch("/nope")).status).toBe(404)

    const wrong = await server.fetch("/users/1", { method: "DELETE" })
    expect(wrong.status).toBe(405)
    expect(wrong.headers.get("allow")).toBe("GET")
  })

  it("serves the health probes", async () => {
    const server = await serveOnFastify()
    expect((await server.fetch("/health/live")).status).toBe(200)
  })

  it("exposes the instance for ecosystem plugins", async () => {
    const adapter = new FastifyHttpAdapter()
    expect(adapter.instance).toBeDefined()
    expect(typeof adapter.instance.register).toBe("function")
    await adapter.close()
  })

  it("supports onUpgrade, applies server timeouts, strips 204 content-length, and guards double-send", async () => {
    const adapter = new FastifyHttpAdapter({ keepAliveTimeout: 4_321, requestTimeout: 9_876 })
    let upgradePath = ""
    let postSendThrew = false

    adapter.onUpgrade((request, socket) => {
      upgradePath = request.url ?? ""
      socket.write("HTTP/1.1 101 Switching Protocols\r\n\r\n")
      socket.destroy()
    })

    adapter.bind(async (request, response) => {
      if (request.path === "/empty") {
        response.status(204).header("content-length", "123")
        await response.send(null)
        try {
          response.header("x-late", "1")
        } catch {
          postSendThrew = true
        }
        return
      }
      await response.send("ok")
    })

    const address = await adapter.listen({ port: 0, host: "127.0.0.1" })
    expect(adapter.instance.server.keepAliveTimeout).toBe(4_321)
    expect(adapter.instance.server.requestTimeout).toBe(9_876)

    const emptyRes = await fetch(`${address.url}/empty`)
    expect(emptyRes.status).toBe(204)
    expect(emptyRes.headers.get("content-length")).toBeNull()
    expect(postSendThrew).toBe(true)

    // Exercise raw HTTP upgrade through Fastify's underlying server.
    const upgradeReply = await new Promise<string>((resolve, reject) => {
      const sock = connectTcp({ host: "127.0.0.1", port: address.port }, () => {
        sock.write(
          "GET /ws/chat HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
        )
      })
      let data = ""
      sock.on("data", (chunk) => {
        data += chunk.toString("utf8")
      })
      sock.on("close", () => resolve(data))
      sock.on("error", reject)
    })
    expect(upgradePath).toBe("/ws/chat")
    expect(upgradeReply).toContain("101 Switching Protocols")

    await adapter.close(50)
  })
})
