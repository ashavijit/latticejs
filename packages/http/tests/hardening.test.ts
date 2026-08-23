import { Application, createLogger, Module, type ModuleRef, Scope } from "@latticejs/core"
import { dto, string, uuid } from "@latticejs/data"
import { Contract, type ContractContext, Controller, Get, HttpModule } from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"

const running: Application[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()))
})

async function boot(root: ModuleRef) {
  const app = await Application.create(root, { silent: true, shutdownHooks: false })
  running.push(app)
  const [address] = await app.listen(0, "127.0.0.1")
  const url = (address as { url: string }).url
  return { app, call: (path: string, init?: RequestInit) => fetch(`${url}${path}`, init) }
}

const ItemResponse = dto({ id: uuid(), name: string() }, { name: "Item" })

@Controller("/probe")
class ProbeController {
  @Get("/late-fail")
  async lateFail(): Promise<never> {
    await new Promise((resolve) => setTimeout(resolve, 150))
    throw new Error("late failure after the timeout already answered")
  }

  @Get("/list")
  @Contract({ response: ItemResponse })
  list(): unknown {
    return [{ id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: "a", secret: "keep-me" }]
  }

  @Get("/one")
  @Contract({ response: ItemResponse })
  one(_ctx: ContractContext<Record<string, never>>): unknown {
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: "a", secret: "drop-me" }
  }
}

let stamps = 0

@Controller("/stamp", { scope: Scope.Request })
class StampController {
  readonly stamp = ++stamps

  @Get()
  read(): unknown {
    return { stamp: this.stamp }
  }
}

@Module({ name: "probe", controllers: [ProbeController, StampController] })
class ProbeModule {}

describe("timeout does not leak unhandled rejections", () => {
  it("answers 408 and swallows the loser's late failure", async () => {
    const seen: unknown[] = []
    const listener = (reason: unknown): void => {
      seen.push(reason)
    }
    process.on("unhandledRejection", listener)

    try {
      @Module({ name: "app", imports: [HttpModule.forRoot({ timeout: { ms: 50 } }), ProbeModule] })
      class AppModule {}

      const { call } = await boot(AppModule)

      const response = await call("/probe/late-fail")
      expect(response.status).toBe(408)

      await new Promise((resolve) => setTimeout(resolve, 250))

      const ours = seen.filter(
        (reason) => reason instanceof Error && reason.message.includes("late failure"),
      )
      expect(ours).toEqual([])
    } finally {
      process.off("unhandledRejection", listener)
    }
  })
})

describe("request-scoped controllers", () => {
  it("boots, and builds a fresh instance per request", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({}), ProbeModule] })
    class AppModule {}

    const { call } = await boot(AppModule)

    const first = (await (await call("/stamp")).json()) as { stamp: number }
    const second = (await (await call("/stamp")).json()) as { stamp: number }

    expect(first.stamp).not.toBe(second.stamp)
  })
})

describe("response contracts on mismatched shapes", () => {
  it("passes a non-conforming result through instead of collapsing it to {}", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({}), ProbeModule] })
    class AppModule {}

    const { call } = await boot(AppModule)

    const body = (await (await call("/probe/list")).json()) as Record<string, unknown>[]
    expect(Array.isArray(body)).toBe(true)
    expect(body[0]).toMatchObject({ name: "a", secret: "keep-me" })
  })

  it("still strips undeclared fields from a conforming result", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({}), ProbeModule] })
    class AppModule {}

    const { call } = await boot(AppModule)

    const body = (await (await call("/probe/one")).json()) as Record<string, unknown>
    expect(body).toHaveProperty("name")
    expect(body).not.toHaveProperty("secret")
  })
})

describe("application shutdown", () => {
  it("lets concurrent close() calls share one shutdown", async () => {
    @Module({ name: "app", imports: [HttpModule.forRoot({}), ProbeModule] })
    class AppModule {}

    const { app, call } = await boot(AppModule)
    running.length = 0

    await Promise.all([app.close(), app.close(), app.close()])

    await expect(call("/stamp")).rejects.toThrow()
  })

  it("refuses a port override when more than one transport is registered", async () => {
    const failing = {
      name: "second",
      listen: async () => ({ protocol: "x", host: "h", port: 1, url: "x://h:1" }),
      close: async () => undefined,
    }

    @Module({ name: "app", imports: [HttpModule.forRoot({})] })
    class AppModule {}

    const app = await Application.create(AppModule, {
      silent: true,
      shutdownHooks: false,
      plugins: [{ name: "extra", start: ({ addTransport }) => addTransport(failing) }],
    })
    running.push(app)

    await expect(app.listen(0)).rejects.toThrowError(/cannot choose which/)
  })
})

describe("logger redaction", () => {
  it("redacts nested secrets and keeps framework fields authoritative", () => {
    const lines: string[] = []
    const logger = createLogger({ sink: (line) => lines.push(line), base: { service: "svc" } })

    logger.info("hello", {
      token: "top-level",
      nested: { password: "deep", ok: 1 },
      level: "spoofed",
    })

    const record = JSON.parse(lines[0] as string) as Record<string, unknown>
    expect(record["token"]).toBe("[redacted]")
    expect((record["nested"] as Record<string, unknown>)["password"]).toBe("[redacted]")
    expect((record["nested"] as Record<string, unknown>)["ok"]).toBe(1)
    expect(record["level"]).toBe("info")
    expect(record["service"]).toBe("svc")
    expect(record["message"]).toBe("hello")
  })
})
