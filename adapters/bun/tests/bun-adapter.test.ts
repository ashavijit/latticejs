import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { BunHttpAdapter, type BunServeFn } from "@latticejs/adapter-bun"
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

/** Bridges `Bun.serve` over `node:http` so the full Bun adapter runs under Node/Vitest. */
function createFakeBunServe(): BunServeFn {
  return async (options) => {
    const server = createServer((req, res) => {
      void handle(req, res)
    })

    const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      const host = req.headers.host ?? `${options.hostname}:${port}`
      const chunks: Uint8Array[] = []
      for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk)
      }
      const method = req.method ?? "GET"
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v)
        } else {
          headers.set(key, value)
        }
      }
      const request = new Request(`http://${host}${req.url ?? "/"}`, {
        method,
        headers,
        ...(method !== "GET" && method !== "HEAD" && chunks.length > 0
          ? { body: Buffer.concat(chunks) }
          : {}),
      })
      const response = await options.fetch(request, bunServer)
      res.statusCode = response.status
      response.headers.forEach((value, key) => {
        if (key === "set-cookie") return
        res.setHeader(key, value)
      })
      const setCookies = response.headers.getSetCookie?.() ?? []
      if (setCookies.length > 0) res.setHeader("set-cookie", setCookies)
      const body = Buffer.from(await response.arrayBuffer())
      res.end(body)
    }

    await new Promise<void>((resolve) => server.listen(options.port, options.hostname, resolve))
    const addr = server.address()
    const port = typeof addr === "object" && addr !== null ? addr.port : options.port

    const bunServer = {
      get port() {
        const current = server.address()
        return typeof current === "object" && current !== null ? current.port : port
      },
      hostname: options.hostname,
      get url() {
        return new URL(`http://${options.hostname}:${this.port}`)
      },
      requestIP: () => ({ address: "127.0.0.1" }),
      stop: async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      },
    }
    return bunServer
  }
}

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

async function serveOnBun() {
  @Module({
    name: "app",
    imports: [
      HttpModule.forRoot({ adapter: new BunHttpAdapter({ serve: createFakeBunServe() }) }),
      UserModule,
    ],
  })
  class AppModule {}

  const server = await createTestServer(AppModule)
  servers.push(server)
  return server
}

describe("the Lattice pipeline on Bun", () => {
  it("serves routes, contracts, response stripping, 404/405, and health probes", async () => {
    const server = await serveOnBun()

    const getRes = await server.fetch("/users/42")
    expect(getRes.status).toBe(200)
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

    const invalid = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    })
    expect(invalid.status).toBe(422)

    expect((await server.fetch("/missing")).status).toBe(404)
    const wrongMethod = await server.fetch("/users/1", { method: "DELETE" })
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get("allow")).toBe("GET")
    expect((await server.fetch("/health/live")).status).toBe(200)
  })
})
