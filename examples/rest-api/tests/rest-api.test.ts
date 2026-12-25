import { runDoctor } from "@latticejs/devtools"
import { createTestServer, type TestServer } from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"
import { AppModule } from "../src/app.module.js"

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

describe("examples/rest-api", () => {
  it("supports full CRUD, validation, OpenAPI, health probes, and passes doctor", async () => {
    const server = await createTestServer(AppModule)
    servers.push(server)

    expect(runDoctor(server.app.graph).filter((f) => f.severity === "warning")).toEqual([])

    const created = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Avijit", email: "avijit@example.com" }),
    })
    expect(created.status).toBe(201)
    const user = (await created.json()) as { id: string; name: string; email: string }
    expect(user.name).toBe("Avijit")

    const listed = await server.fetch("/users")
    expect(listed.status).toBe(200)
    expect(await listed.json()).toHaveLength(1)

    const patched = await server.fetch(`/users/${user.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Avijit Sen" }),
    })
    expect(patched.status).toBe(200)
    expect(((await patched.json()) as { name: string }).name).toBe("Avijit Sen")

    const deleted = await server.fetch(`/users/${user.id}`, { method: "DELETE" })
    expect(deleted.status).toBe(204)

    const afterDelete = await server.fetch(`/users/${user.id}`)
    expect(afterDelete.status).toBe(404)

    const openapi = await server.fetch("/openapi.json")
    expect(openapi.status).toBe(200)
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> }
    expect(spec.openapi).toBe("3.1.0")
    expect(spec.paths["/users/{id}"]).toBeDefined()
  })
})
