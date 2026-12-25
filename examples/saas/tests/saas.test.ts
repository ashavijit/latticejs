import { runDoctor } from "@latticejs/devtools"
import { createTestServer, type TestServer } from "@latticejs/http"
import { afterEach, describe, expect, it } from "vitest"
import { AppModule } from "../src/app.module.js"

const servers: TestServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

describe("examples/saas", () => {
  it("isolates tenant state and dispatches per-tenant pricing variants cleanly", async () => {
    const server = await createTestServer(AppModule)
    servers.push(server)

    expect(runDoctor(server.app.graph).filter((f) => f.severity === "warning")).toEqual([])

    const acmeCreate = await server.fetch("/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "x-tenant-id": "acme" },
      body: JSON.stringify({ name: "Acme Core", seats: 10 }),
    })
    expect(acmeCreate.status).toBe(201)

    const acmeList = await server.fetch("/projects", {
      headers: { "x-tenant-id": "acme" },
    })
    expect(await acmeList.json()).toHaveLength(1)

    const globexList = await server.fetch("/projects", {
      headers: { "x-tenant-id": "globex" },
    })
    expect(await globexList.json()).toEqual([])

    const acmeQuote = await server.fetch("/projects/quote?seats=10", {
      headers: { "x-tenant-id": "acme" },
    })
    expect(await acmeQuote.json()).toEqual({
      tenantId: "acme",
      tier: "enterprise",
      seats: 10,
      monthlyUsd: 190,
    })

    const globexQuote = await server.fetch("/projects/quote?seats=10", {
      headers: { "x-tenant-id": "globex" },
    })
    expect(await globexQuote.json()).toEqual({
      tenantId: "globex",
      tier: "standard",
      seats: 10,
      monthlyUsd: 290,
    })

    const missingTenant = await server.fetch("/projects")
    expect(missingTenant.status).toBeGreaterThanOrEqual(400)
  })
})
