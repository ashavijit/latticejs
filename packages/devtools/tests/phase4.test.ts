import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  Application,
  defineModule,
  defineService,
  Injectable,
  Module,
  Scope,
  tenantProvider,
  token,
} from "@latticejs/core"
import {
  analyzeProject,
  buildArtifacts,
  computeGraphChecksum,
  createDevtoolsHandler,
  reconcileGraphs,
  renderDevtoolsHtml,
  renderGraphDot,
  renderGraphMermaid,
} from "@latticejs/devtools"
import { describe, expect, it } from "vitest"

describe("devtools graph rendering and UI", () => {
  it("renders full Mermaid and DOT graphs including routes, events, workflows, queues, and tenant variants", () => {
    const PRICING = token<{ rate: number }>("Pricing")
    const BasePricing = defineService({ name: "BasePricing", factory: () => ({ rate: 1 }) })
    const AcmePricing = defineService({ name: "AcmePricing", factory: () => ({ rate: 0.8 }) })
    const Pricing = tenantProvider({
      provide: PRICING,
      byTenant: { acme: AcmePricing },
      fallback: BasePricing,
    })
    const BillingModule = defineModule({
      name: "billing",
      providers: [BasePricing, AcmePricing, Pricing],
      exports: [PRICING],
    })

    const baseGraph = {
      version: 1,
      root: "app",
      modules: [
        {
          id: "module:billing",
          name: "billing",
          global: false,
          internal: false,
          imports: [],
          providers: [
            "provider:billing/BasePricing",
            "provider:billing/AcmePricing",
            "provider:billing/Pricing",
          ],
          controllers: ["provider:billing/BillingController"],
          exports: ["provider:billing/Pricing"],
        },
      ],
      providers: [
        {
          id: "provider:billing/BasePricing",
          name: "BasePricing",
          module: "module:billing",
          kind: "factory" as const,
          scope: Scope.Singleton,
          visibility: "internal" as const,
          role: "provider" as const,
          implementation: undefined,
          dependencies: [],
          internal: false,
          variants: undefined,
          variantOf: undefined,
        },
        {
          id: "provider:billing/AcmePricing",
          name: "AcmePricing",
          module: "module:billing",
          kind: "factory" as const,
          scope: Scope.Singleton,
          visibility: "internal" as const,
          role: "provider" as const,
          implementation: undefined,
          dependencies: [],
          internal: false,
          variants: undefined,
          variantOf: "acme",
        },
        {
          id: "provider:billing/Pricing",
          name: "Pricing",
          module: "module:billing",
          kind: "factory" as const,
          scope: Scope.Tenant,
          visibility: "public" as const,
          role: "provider" as const,
          implementation: undefined,
          dependencies: [],
          internal: false,
          variants: {
            byTenant: { acme: "provider:billing/AcmePricing" },
            fallback: "provider:billing/BasePricing",
          },
          variantOf: undefined,
        },
        {
          id: "provider:billing/BillingController",
          name: "BillingController",
          module: "module:billing",
          kind: "class" as const,
          scope: Scope.Singleton,
          visibility: "internal" as const,
          role: "controller" as const,
          implementation: "BillingController",
          dependencies: ["provider:billing/Pricing"],
          internal: false,
          variants: undefined,
          variantOf: undefined,
        },
      ],
      routes: [
        {
          id: "route:POST /invoices",
          method: "POST",
          path: "/invoices",
          module: "module:billing",
          controller: "provider:billing/BillingController",
          handler: "create",
          contracts: { body: "CreateInvoice" },
        },
        {
          id: "route:WS /ws/invoices",
          method: "WS",
          path: "/ws/invoices",
          module: "module:http",
          controller: undefined,
          handler: "socket",
          contracts: {},
        },
      ],
      events: [
        {
          id: "event:InvoiceIssued",
          name: "InvoiceIssued",
          module: "module:events",
          producers: [],
          consumers: ["provider:billing/BillingController#onIssued"],
        },
      ],
      workflows: [
        {
          id: "workflow:InvoiceSaga",
          name: "InvoiceSaga",
          module: "module:workflows",
          steps: ["reserve", "charge", "notify"],
          trigger: "InvoiceIssued",
        },
      ],
      queues: [
        {
          id: "queue:send-invoice",
          name: "send-invoice",
          module: "module:queues",
          workers: 2,
        },
      ],
      dependencies: [
        {
          id: "e1",
          from: "provider:billing/BillingController",
          to: "provider:billing/Pricing",
          kind: "provides" as const,
        },
        {
          id: "e2",
          from: "provider:billing/BillingController",
          to: "route:POST /invoices",
          kind: "handles" as const,
        },
        {
          id: "e3",
          from: "event:InvoiceIssued",
          to: "workflow:InvoiceSaga",
          kind: "triggers" as const,
        },
      ],
    }

    expect(BillingModule.name).toBe("billing")

    const mermaid = renderGraphMermaid(baseGraph)
    expect(mermaid).toContain("graph TD")
    expect(mermaid).toContain("subgraph module_billing")
    expect(mermaid).toContain("POST /invoices")
    expect(mermaid).toContain("WS /ws/invoices")
    expect(mermaid).toContain("event: InvoiceIssued")
    expect(mermaid).toContain("workflow: InvoiceSaga (3 steps)")
    expect(mermaid).toContain("queue: send-invoice (2w)")
    expect(mermaid).toContain("tenant:acme")
    expect(mermaid).toContain("fallback")
    expect(mermaid).toContain("triggers")

    const dot = renderGraphDot(baseGraph)
    expect(dot).toContain("digraph application")
    expect(dot).toContain("cluster_module_billing")
    expect(dot).toContain("InvoiceSaga (3)")
    expect(dot).toContain("send-invoice (2w)")
    expect(dot).toContain('label="tenant:acme"')
  })

  it("renders self-contained Devtools HTML and serves live JSON endpoints", async () => {
    @Injectable()
    class UsersService {}

    @Module({ name: "users", providers: [UsersService], exports: [UsersService] })
    class UsersModule {}

    @Module({ name: "app", imports: [UsersModule] })
    class AppModule {}

    const { graph } = await Application.inspect(AppModule)
    const html = renderDevtoolsHtml(graph, { title: "Demo UI" })
    expect(html).toContain("<!doctype html>")
    expect(html).toContain("Demo UI")
    expect(html).toContain("UsersService")

    const handler = createDevtoolsHandler({
      getGraph: () => graph,
      getState: () => ({ healthy: true }),
    })
    const server = createServer((req, res) => {
      void handler(req, res)
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const addr = server.address() as { port: number }
    const base = `http://127.0.0.1:${addr.port}`

    try {
      const page = await fetch(`${base}/__lattice`)
      expect(page.status).toBe(200)
      expect(await page.text()).toContain("LatticeJS Devtools")

      const graphRes = await fetch(`${base}/__lattice/api/graph`)
      expect(graphRes.status).toBe(200)
      const fetchedGraph = (await graphRes.json()) as { root: string }
      expect(fetchedGraph.root).toBe("module:app")

      const stateRes = await fetch(`${base}/__lattice/api/state`)
      expect(await stateRes.json()).toEqual({ healthy: true })
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it("analyzes TypeScript AST statically with zero side effects and reconciles against runtime", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-static-"))
    try {
      mkdirSync(join(dir, "src"), { recursive: true })
      writeFileSync(
        join(dir, "src", "app.ts"),
        `import { Injectable, Module } from "@latticejs/core"
import { Controller, Get } from "@latticejs/http"

if (process.env.MUST_NOT_THROW) throw new Error("boom")

@Injectable()
export class UserService {}

@Controller("/users")
export class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}
  @Get("/")
  list() { return [] }
}

@Module({ name: "app", providers: [UserService], controllers: [UserController] })
export class AppModule {}
`,
      )

      const analysis = analyzeProject({ root: dir })
      expect(analysis.graph.modules.map((m) => m.name)).toEqual(["app"])
      expect(analysis.graph.providers.map((p) => p.name).sort()).toEqual([
        "UserController",
        "UserService",
      ])
      expect(analysis.graph.routes.map((r) => r.id)).toEqual(["route:GET /users"])
      expect(analysis.sourceMap["provider:app/UserService"]?.file).toBe("src/app.ts")
      expect(analysis.diagnostics).toEqual([])

      const artifacts = buildArtifacts(analysis.graph)
      expect(artifacts.checksum).toBe(computeGraphChecksum(analysis.graph))
      expect(artifacts.providers.order).toEqual([
        "provider:app/UserService",
        "provider:app/UserController",
      ])

      const reconciled = reconcileGraphs(analysis.graph, {
        ...analysis.graph,
        modules: [
          ...analysis.graph.modules,
          {
            id: "module:runtime-only",
            name: "runtime-only",
            global: true,
            internal: true,
            imports: [],
            providers: [],
            controllers: [],
            exports: [],
          },
        ],
      })
      expect(reconciled.onlyRuntime).toEqual(["module:runtime-only"])
      expect(reconciled.matched).toContain("provider:app/UserService")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
