import {
  Application,
  type ApplicationGraph,
  Injectable,
  Module,
  type ModuleRef,
} from "@latticejs/core"
import {
  dependentsOf,
  diffGraphs,
  doctorRules,
  moduleSurface,
  runDoctor,
} from "@latticejs/devtools"
import { describe, expect, it } from "vitest"

function graphFixture(overrides: Partial<ApplicationGraph> = {}): ApplicationGraph {
  return {
    version: 1,
    root: "module:app",
    modules: [
      {
        id: "module:app",
        name: "app",
        global: false,
        internal: false,
        imports: [],
        providers: ["provider:app/A", "provider:app/B"],
        controllers: [],
        exports: ["provider:app/A", "provider:app/B"],
      },
    ],
    providers: [
      provider("provider:app/A", "A", []),
      provider("provider:app/B", "B", ["provider:app/A"]),
    ],
    routes: [],
    events: [],
    workflows: [],
    queues: [],
    dependencies: [],
    ...overrides,
  }
}

function provider(
  id: string,
  name: string,
  dependencies: string[],
): ApplicationGraph["providers"][number] {
  return {
    id,
    name,
    module: "module:app",
    kind: "class",
    scope: "singleton",
    visibility: "public",
    role: "provider",
    implementation: name,
    dependencies,
    internal: false,
    variants: undefined,
    variantOf: undefined,
  }
}

describe("runDoctor", () => {
  it("flags orphan events, workerless queues and uncontracted routes", () => {
    const graph = graphFixture({
      events: [
        { id: "event:Ghost", name: "Ghost", module: "module:events", producers: [], consumers: [] },
      ],
      queues: [{ id: "queue:idle", name: "idle", module: "module:queues", workers: 0 }],
      routes: [
        {
          id: "route:POST /users",
          method: "POST",
          path: "/users",
          module: "module:app",
          controller: undefined,
          handler: "create",
          contracts: {},
        },
      ],
    })

    const findings = runDoctor(graph)
    const rules = findings.map((finding) => finding.rule)

    expect(rules).toContain("orphan-event")
    expect(rules).toContain("workerless-queue")
    expect(rules).toContain("uncontracted-route")
  })

  it("flags an exported provider nothing consumes, but not one that is used", () => {
    const findings = runDoctor(graphFixture())
    const unused = findings.filter((finding) => finding.rule === "unused-export")

    // B depends on A, so A's export is "used"; B itself is exported and unconsumed.
    expect(unused.map((finding) => finding.location)).toEqual(["provider:app/B"])
  })

  it("fires god-module only past the threshold", () => {
    const many = Array.from({ length: 16 }, (_, index) =>
      provider(`provider:app/P${index}`, `P${index}`, []),
    )
    const graph = graphFixture({
      modules: [
        {
          id: "module:app",
          name: "app",
          global: false,
          internal: false,
          imports: [],
          providers: many.map((node) => node.id),
          controllers: [],
          exports: [],
        },
      ],
      providers: many,
    })

    expect(runDoctor(graph).some((finding) => finding.rule === "god-module")).toBe(true)
    expect(
      runDoctor(graph, { thresholds: { godModuleProviders: 20 } }).some(
        (finding) => finding.rule === "god-module",
      ),
    ).toBe(false)
  })

  it("runs only the requested rules", () => {
    const graph = graphFixture({
      events: [
        { id: "event:Ghost", name: "Ghost", module: "module:events", producers: [], consumers: [] },
      ],
    })

    const findings = runDoctor(graph, { rules: ["god-module"] })
    expect(findings).toEqual([])
    expect(doctorRules()).toContain("orphan-event")
  })
})

describe("diffGraphs", () => {
  it("reports added, removed and changed nodes by stable id", () => {
    const before = graphFixture()
    const after = graphFixture({
      providers: [
        provider("provider:app/A", "A", []),
        provider("provider:app/C", "C", ["provider:app/A"]),
      ],
      routes: [
        {
          id: "route:GET /x",
          method: "GET",
          path: "/x",
          module: "module:app",
          controller: undefined,
          handler: "x",
          contracts: {},
        },
      ],
      modules: [
        { ...(graphFixture().modules[0] as ApplicationGraph["modules"][number]), exports: [] },
      ],
    })

    const diff = diffGraphs(before, after)

    expect(diff.clean).toBe(false)
    expect(diff.added).toEqual(["provider:app/C", "route:GET /x"])
    expect(diff.removed).toEqual(["provider:app/B"])
    expect(diff.changed.map((change) => change.id)).toEqual(["module:app"])
  })

  it("is clean for identical graphs", () => {
    expect(diffGraphs(graphFixture(), graphFixture()).clean).toBe(true)
  })
})

describe("queries", () => {
  it("computes transitive dependents (the blast radius)", () => {
    const graph = graphFixture({
      providers: [
        provider("provider:app/A", "A", []),
        provider("provider:app/B", "B", ["provider:app/A"]),
        provider("provider:app/C", "C", ["provider:app/B"]),
      ],
    })

    expect(dependentsOf(graph, "provider:app/A").map((node) => node.name)).toEqual(["B", "C"])
  })

  it("lists a module's whole surface", () => {
    const graph = graphFixture({
      queues: [{ id: "queue:q", name: "q", module: "module:app", workers: 1 }],
    })

    expect(moduleSurface(graph, "module:app")).toEqual([
      "provider:app/A",
      "provider:app/B",
      "queue:q",
    ])
  })
})

describe("against a live application", () => {
  it("accepts the graph Application.inspect produces", async () => {
    @Injectable()
    class Service {}

    @Module({ name: "app", providers: [Service], exports: [Service] })
    class AppModule {}

    const { graph } = await Application.inspect(AppModule as ModuleRef)
    const findings = runDoctor(graph)

    // The lone exported, unconsumed provider is exactly what unused-export exists to flag.
    expect(findings.some((finding) => finding.rule === "unused-export")).toBe(true)
  })
})
