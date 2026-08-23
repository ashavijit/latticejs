import { describe, expect, it } from "vitest"
import {
  Application,
  buildGraph,
  defineModule,
  defineService,
  Injectable,
  Module,
  Scope,
  serializeGraph,
  token,
  validateGraph,
} from "../src/index.js"

const BOOT = { silent: true, shutdownHooks: false } as const

describe("graph validation", () => {
  it("detects a circular dependency and names the path", () => {
    const A = token<unknown>("A")
    const B = token<unknown>("B")

    const AppModule = defineModule({
      name: "app",
      providers: [
        { provide: A, inject: [B], useFactory: () => ({}) },
        { provide: B, inject: [A], useFactory: () => ({}) },
      ],
    })

    const { graph, unresolved } = buildGraph(AppModule)
    const issues = validateGraph(graph, unresolved)
    const cycle = issues.find((issue) => issue.rule === "circular-dependency")

    expect(cycle).toBeDefined()
    expect(cycle?.severity).toBe("error")
    expect(cycle?.trace).toContain("A")
    expect(cycle?.trace).toContain("B")
  })

  it("rejects a singleton that depends on a request-scoped provider", async () => {
    @Injectable({ scope: Scope.Request })
    class RequestState {}

    @Injectable()
    class Cached {
      static deps = [RequestState]
      constructor(readonly state: RequestState) {}
    }

    @Module({ providers: [RequestState, Cached] })
    class AppModule {}

    await expect(Application.create(AppModule, BOOT)).rejects.toThrowError(
      /singleton-scoped but depends on RequestState, which is request-scoped/,
    )
  })

  it("allows a request-scoped provider to depend on a singleton", async () => {
    @Injectable()
    class Config {}

    @Injectable({ scope: Scope.Request })
    class Handler {
      static deps = [Config]
      constructor(readonly config: Config) {}
    }

    @Module({ providers: [Config, Handler] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect(app.graph.providers.some((node) => node.name === "Handler")).toBe(true)
    await app.close()
  })

  it("warns about a provider nothing consumes", () => {
    @Injectable()
    class Orphan {}

    const AppModule = defineModule({ name: "app", providers: [Orphan] })
    const { graph, unresolved } = buildGraph(AppModule)
    const issues = validateGraph(graph, unresolved)

    expect(issues.find((issue) => issue.rule === "unused-provider")?.severity).toBe("warning")
  })

  it("reports the owning module when a dependency is not exported", () => {
    @Injectable()
    class Hidden {}

    @Injectable()
    class Consumer {
      static deps = [Hidden]
      constructor(readonly hidden: Hidden) {}
    }

    const FeatureModule = defineModule({ name: "feature", providers: [Hidden] })
    const AppModule = defineModule({
      name: "app",
      imports: [FeatureModule],
      providers: [Consumer],
    })

    const { graph, unresolved } = buildGraph(AppModule)
    const issue = validateGraph(graph, unresolved).find(
      (entry) => entry.rule === "unresolved-dependency",
    )

    expect(issue?.fix).toContain('Module "feature" provides Hidden but does not export it')
  })

  it("rejects two modules sharing a name", () => {
    const first = defineModule({ name: "users", providers: [] })
    const second = defineModule({ name: "users", providers: [] })
    const AppModule = defineModule({ name: "app", imports: [first, second] })

    expect(() => buildGraph(AppModule)).toThrowError(/both named "users"/)
  })
})

describe("dual-API parity", () => {
  it("produces a structurally identical graph from decorators and defineX", () => {
    @Injectable()
    class Repository {
      find(): string {
        return "row"
      }
    }

    @Injectable({ deps: [Repository] })
    class Service {
      constructor(private readonly repo: Repository) {}
      run(): string {
        return this.repo.find()
      }
    }

    @Module({ name: "app", providers: [Repository, Service], exports: [Service] })
    class DecoratedModule {}

    const RepositoryDefinition = defineService({
      name: "Repository",
      factory: () => ({ find: () => "row" }),
    })

    const ServiceDefinition = defineService({
      name: "Service",
      inject: [RepositoryDefinition],
      factory: (repo) => ({ run: () => repo.find() }),
    })

    const DeclarativeModule = defineModule({
      name: "app",
      providers: [RepositoryDefinition, ServiceDefinition],
      exports: [ServiceDefinition],
    })

    expect(structure(buildGraph(DeclarativeModule).graph)).toEqual(
      structure(buildGraph(DecoratedModule).graph),
    )
  })

  it("serializes deterministically across runs", () => {
    const build = () => {
      const Feature = defineModule({
        name: "feature",
        providers: [{ provide: token<number>("N"), useValue: 1 }],
      })
      return serializeGraph(buildGraph(defineModule({ name: "app", imports: [Feature] })).graph)
    }

    expect(build()).toBe(build())
  })

  it("contains no functions or class references", async () => {
    @Injectable()
    class Service {}

    @Module({ providers: [Service], exports: [Service] })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    expect(() => JSON.parse(serializeGraph(app.graph))).not.toThrow()
    await app.close()
  })
})

function structure(graph: ReturnType<typeof buildGraph>["graph"]): unknown {
  return {
    root: graph.root,
    modules: [...graph.modules]
      .map((node) => ({ ...node, imports: [...node.imports].sort() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    providers: [...graph.providers]
      .map((node) => ({
        id: node.id,
        name: node.name,
        module: node.module,
        scope: node.scope,
        visibility: node.visibility,
        role: node.role,
        dependencies: [...node.dependencies].sort(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    dependencies: [...graph.dependencies].map((edge) => edge.id).sort(),
  }
}
