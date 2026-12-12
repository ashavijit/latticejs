import { Container, type ResolveOptions } from "../di/container.js"
import { type NormalizedProvider, normalizeProvider, type Provider } from "../di/provider.js"
import type { InjectionToken, Resolved } from "../di/token.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { buildGraph, collectModuleDefinitions, type GraphBindings } from "../graph/builder.js"
import type {
  ApplicationGraph,
  DependencyEdge,
  EventNode,
  QueueNode,
  RouteNode,
  WorkflowNode,
} from "../graph/nodes.js"
import { assertGraphValid, type GraphIssue, validateGraph } from "../graph/validator.js"
import { LifecycleManager } from "../lifecycle/lifecycle-manager.js"
import type { ModuleRef } from "../module/types.js"
import {
  createLogger,
  createNoopLogger,
  type Logger,
  type LogLevel,
} from "../observability/logger.js"
import { createRuntimeModule, type RuntimeRefs } from "../runtime/runtime-module.js"
import { renderBanner } from "./banner.js"
import { instantiatePlugin, type Plugin } from "./plugin.js"
import { isTransport, type Transport, type TransportAddress } from "./transport.js"

export interface ApplicationOptions {
  /** Service name attached to every log line and trace. */
  name?: string
  /** Replaces the built-in logger entirely. */
  logger?: Logger
  /** Minimum level for the built-in logger. Ignored when `logger` is supplied. */
  logLevel?: LogLevel
  /** Suppresses all framework output, including the startup banner. */
  silent?: boolean
  /** Human-readable log output instead of NDJSON. */
  pretty?: boolean
  /** Extensions that contribute to the graph and the runtime. */
  plugins?: readonly Plugin[]
  /** Refuses to start when graph validation produces warnings. */
  strict?: boolean
  /** Installs SIGINT/SIGTERM handlers that call {@link Application.close}. */
  shutdownHooks?: boolean
  /**
   * Replaces providers by token without touching the graph.
   *
   * Made for tests: the graph — and therefore validation, routes and dependents — stays
   * exactly as production builds it, only the implementation behind the token changes. An
   * override must not declare dependencies of its own, because dependency wiring is decided
   * by the graph node it replaces.
   */
  overrides?: readonly Provider[]
}

export interface InspectOptions extends ApplicationOptions {
  /** Return validation errors in `issues` instead of throwing on the first error. */
  allowInvalid?: boolean
}

/**
 * A booted LatticeJS application.
 *
 * `create()` performs the whole bootstrap short of binding transports: it lowers the module
 * tree into the Application Graph, validates it, lets plugins contribute, freezes it,
 * constructs every singleton and runs the init hooks. By the time it resolves, the only
 * thing left is to listen.
 *
 * @example
 * ```ts
 * const app = await Application.create(AppModule, { name: "payments" })
 * await app.listen(3000)
 * ```
 */
export class Application {
  readonly #graph: ApplicationGraph
  readonly #bindings: GraphBindings
  readonly #container: Container
  readonly #lifecycle: LifecycleManager
  readonly #logger: Logger
  readonly #options: ApplicationOptions
  readonly #plugins: readonly Plugin[]
  readonly #issues: readonly GraphIssue[]
  readonly #transports: Transport[] = []
  readonly #addresses: TransportAddress[] = []
  #state: "created" | "listening" | "closing" | "closed" = "created"
  #signalHandlers: (() => void)[] = []
  #closePromise: Promise<void> | undefined

  private constructor(init: {
    graph: ApplicationGraph
    bindings: GraphBindings
    container: Container
    lifecycle: LifecycleManager
    logger: Logger
    options: ApplicationOptions
    plugins: readonly Plugin[]
    issues: readonly GraphIssue[]
  }) {
    this.#graph = init.graph
    this.#bindings = init.bindings
    this.#container = init.container
    this.#lifecycle = init.lifecycle
    this.#logger = init.logger
    this.#options = init.options
    this.#plugins = init.plugins
    this.#issues = init.issues
  }

  /**
   * Builds, validates and boots an application from its root module.
   *
   * @throws {LatticeError} On any graph error: a circular dependency, an unresolvable token,
   * a module boundary violation or a widened scope. The message names the location and the fix.
   */
  static async create(root: ModuleRef, options: ApplicationOptions = {}): Promise<Application> {
    const logger = resolveLogger(options)
    const refs: RuntimeRefs = { container: undefined, logger, graph: undefined }
    const plugins = [
      ...(options.plugins ?? []),
      ...collectModuleDefinitions(root).flatMap((definition) => definition.plugins),
    ].map(instantiatePlugin)

    const {
      graph: base,
      bindings,
      unresolved,
    } = buildGraph(root, {
      globals: [createRuntimeModule(refs)],
    })
    const issues = assertGraphValid(base, unresolved)

    if (options.strict === true && issues.length > 0) {
      throw new LatticeError(
        LatticeErrorCode.GRAPH_FROZEN,
        `Strict mode: the application graph produced ${issues.length} warning${issues.length === 1 ? "" : "s"}.`,
        {
          fix: "Resolve the warnings listed by `lattice doctor`, or drop `strict: true`.",
          details: { issues: issues.map((issue) => issue.message) },
        },
      )
    }

    const routes: RouteNode[] = []
    const events: EventNode[] = []
    const workflows: WorkflowNode[] = []
    const queues: QueueNode[] = []
    const edges: DependencyEdge[] = [...base.dependencies]

    for (const plugin of plugins) {
      await plugin.setup?.({
        graph: base,
        bindings,
        logger: logger.child({ plugin: plugin.name }),
        addRoutes: (nodes) => routes.push(...nodes),
        addEvents: (nodes) => events.push(...nodes),
        addWorkflows: (nodes) => workflows.push(...nodes),
        addQueues: (nodes) => queues.push(...nodes),
        addEdges: (contributed) => edges.push(...contributed),
      })
    }

    const graph: ApplicationGraph = Object.freeze({
      ...base,
      routes: Object.freeze(routes),
      events: Object.freeze(events),
      workflows: Object.freeze(workflows),
      queues: Object.freeze(queues),
      dependencies: Object.freeze(edges),
    })

    for (const plugin of plugins) {
      await plugin.finalize?.(graph)
    }

    const containerGraph = applyProviderOverrides(graph, bindings, options.overrides ?? [])

    const container = new Container(containerGraph, bindings)
    const lifecycle = new LifecycleManager(container)
    refs.container = container
    refs.graph = graph

    const app = new Application({
      graph,
      bindings,
      container,
      lifecycle,
      logger,
      options,
      plugins,
      issues,
    })

    await container.instantiateEager()

    for (const plugin of plugins) {
      await plugin.start?.({
        graph,
        bindings,
        container,
        logger: logger.child({ plugin: plugin.name }),
        addTransport: (transport) => app.#transports.push(transport),
        addLifecycleListener: (name, instance) => lifecycle.addListener(name, instance),
      })
    }

    for (const { node, instance } of await container.instances()) {
      if (isTransport(instance) && !app.#transports.includes(instance)) {
        logger.debug("Discovered transport", { provider: node.name })
        app.#transports.push(instance)
      }
    }

    await lifecycle.run("onGraphReady", graph)
    await lifecycle.run("onModuleInit")
    await lifecycle.run("onApplicationBootstrap")
    await lifecycle.run("onModuleReady")

    if (options.shutdownHooks !== false) app.#installSignalHandlers()

    return app
  }

  /**
   * Builds and validates the graph without constructing anything.
   *
   * Plugins contribute their nodes, so routes and events are present — but no provider is
   * instantiated, no lifecycle hook runs and no transport binds. This is what `lattice graph`,
   * `lattice routes` and `lattice doctor` use: inspecting an application must never open a
   * database connection or start a server as a side effect.
   */
  static async inspect(
    root: ModuleRef,
    options: InspectOptions = {},
  ): Promise<{ graph: ApplicationGraph; issues: readonly GraphIssue[] }> {
    const logger = resolveLogger({ ...options, silent: options.silent ?? true })
    const refs: RuntimeRefs = { container: undefined, logger, graph: undefined }
    const plugins = [
      ...(options.plugins ?? []),
      ...collectModuleDefinitions(root).flatMap((definition) => definition.plugins),
    ].map(instantiatePlugin)

    const {
      graph: base,
      bindings,
      unresolved,
    } = buildGraph(root, {
      globals: [createRuntimeModule(refs)],
    })
    const issues =
      options.allowInvalid === true
        ? validateGraph(base, unresolved)
        : assertGraphValid(base, unresolved)

    const routes: RouteNode[] = []
    const events: EventNode[] = []
    const workflows: WorkflowNode[] = []
    const queues: QueueNode[] = []
    const edges: DependencyEdge[] = [...base.dependencies]

    for (const plugin of plugins) {
      await plugin.setup?.({
        graph: base,
        bindings,
        logger: logger.child({ plugin: plugin.name }),
        addRoutes: (nodes) => routes.push(...nodes),
        addEvents: (nodes) => events.push(...nodes),
        addWorkflows: (nodes) => workflows.push(...nodes),
        addQueues: (nodes) => queues.push(...nodes),
        addEdges: (contributed) => edges.push(...contributed),
      })
    }

    const graph: ApplicationGraph = Object.freeze({
      ...base,
      routes: Object.freeze(routes),
      events: Object.freeze(events),
      workflows: Object.freeze(workflows),
      queues: Object.freeze(queues),
      dependencies: Object.freeze(edges),
    })

    for (const plugin of plugins) {
      await plugin.finalize?.(graph)
    }

    return { graph, issues }
  }

  /** The frozen Application Graph this instance was built from. */
  get graph(): ApplicationGraph {
    return this.#graph
  }

  /** The dependency injection container. */
  get container(): Container {
    return this.#container
  }

  /** The application logger, already carrying the service name. */
  get logger(): Logger {
    return this.#logger
  }

  /** Warnings produced by graph validation, in `lattice doctor` order. */
  get issues(): readonly GraphIssue[] {
    return this.#issues
  }

  /** Addresses every transport is listening on. Empty until {@link Application.listen}. */
  get addresses(): readonly TransportAddress[] {
    return this.#addresses
  }

  /** Resolves a provider from the root module's visibility. */
  async resolve<T extends InjectionToken>(
    token: T,
    options?: ResolveOptions,
  ): Promise<Resolved<T>> {
    return this.#container.resolve(token, options)
  }

  /**
   * Starts every registered transport and marks the application ready.
   *
   * @param port - Overrides the port a single registered transport was configured with.
   * @param host - Overrides the host in the same way.
   *
   * @throws {LatticeError} When no transport is registered.
   */
  async listen(port?: number, host?: string): Promise<readonly TransportAddress[]> {
    if (this.#state === "listening") {
      throw new LatticeError(
        LatticeErrorCode.ALREADY_STARTED,
        "The application is already listening.",
        {
          fix: "Call `listen()` once. Use `app.addresses` to read where it bound.",
        },
      )
    }

    if (this.#state === "closing" || this.#state === "closed") {
      throw new LatticeError(
        LatticeErrorCode.ALREADY_STARTED,
        `Cannot call listen() on an application that is ${this.#state}.`,
        {
          fix: "Create a new Application instance with Application.create() instead of reusing a closed one.",
        },
      )
    }

    if (this.#transports.length === 0) {
      const hasControllers = this.#graph.providers.some((node) => node.role === "controller")
      throw new LatticeError(
        LatticeErrorCode.NOT_STARTED,
        hasControllers
          ? "The application declares controllers but no transport is registered."
          : "The application has no transport to listen on.",
        {
          fix: "Add `HttpModule.forRoot({ port: 3000 })` to your root module's imports, or install @latticejs/http.",
        },
      )
    }

    if ((port !== undefined || host !== undefined) && this.#transports.length > 1) {
      throw new LatticeError(
        LatticeErrorCode.INVALID_ARGUMENT,
        `listen(${port ?? ""}) cannot choose which of ${this.#transports.length} transports to override.`,
        {
          fix: "Configure each transport's port where it is registered, and call listen() with no arguments.",
        },
      )
    }

    for (const transport of this.#transports) {
      applyOverrides(transport, port, host)
      this.#addresses.push(await transport.listen())
    }

    this.#state = "listening"

    await this.#lifecycle.run(
      "onApplicationListen",
      this.#addresses.map((address) => address.url),
    )
    await this.#lifecycle.run("onApplicationReady")

    if (this.#options.silent !== true) {
      process.stdout.write(renderBanner(this.#graph, this.#addresses, this.#issues))
    }

    return this.#addresses
  }

  /**
   * Shuts down gracefully: drains traffic, destroys modules, disposes the container.
   *
   * Safe to call more than once, including concurrently: every caller awaits the same
   * shutdown rather than a second caller returning while teardown is still in flight —
   * which is exactly what happens when a signal handler and a test's afterEach race.
   *
   * Failures in individual shutdown hooks are logged and do not prevent the rest from
   * running, so one broken teardown cannot wedge a deploy.
   */
  async close(signal?: string): Promise<void> {
    if (this.#state === "closed") return
    this.#closePromise ??= this.#shutdown(signal)
    return this.#closePromise
  }

  async #shutdown(signal?: string): Promise<void> {
    this.#state = "closing"

    const report = (name: string, error: unknown): void => {
      this.#logger.error("Shutdown hook failed", {
        target: name,
        error: error instanceof Error ? error.message : String(error),
      })
    }

    await this.#lifecycle.runSafely("beforeApplicationShutdown", report, signal)

    for (const transport of [...this.#transports].reverse()) {
      try {
        await transport.close()
      } catch (error) {
        report(transport.name, error)
      }
    }

    for (const plugin of [...this.#plugins].reverse()) {
      try {
        await plugin.stop?.()
      } catch (error) {
        report(plugin.name, error)
      }
    }

    await this.#lifecycle.runSafely("onModuleDestroy", report)
    await this.#lifecycle.runSafely("onApplicationShutdown", report, signal)
    try {
      await this.#container.dispose()
    } catch (error) {
      report("container", error)
    } finally {
      this.#removeSignalHandlers()
      this.#addresses.length = 0
      this.#state = "closed"
    }
  }

  #installSignalHandlers(): void {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const handler = (): void => {
        void this.close(signal)
          .then(() => {
            process.exit(0)
          })
          .catch((error: unknown) => {
            this.#logger.error("Shutdown failed", {
              signal,
              error: error instanceof Error ? error.message : String(error),
            })
            process.exit(1)
          })
      }
      this.#signalHandlers.push(() => process.off(signal, handler))
      process.once(signal, handler)
    }
  }

  #removeSignalHandlers(): void {
    for (const remove of this.#signalHandlers) remove()
    this.#signalHandlers = []
  }
}

interface Rebindable {
  port?: number
  host?: string
}

function applyOverrides(transport: Transport, port?: number, host?: string): void {
  const target = transport as unknown as Rebindable
  if (port !== undefined) target.port = port
  if (host !== undefined) target.host = host
}

function applyProviderOverrides(
  graph: ApplicationGraph,
  bindings: GraphBindings,
  overrides: readonly Provider[],
): ApplicationGraph {
  if (overrides.length === 0) return graph
  const instances = bindings.instances as Map<string, NormalizedProvider>
  const patched = new Map<string, { clearVariants: boolean; clearDependencies: boolean }>()

  for (const override of overrides) {
    const normalized = normalizeProvider(override)

    if (normalized.deps.length > 0) {
      throw new LatticeError(
        LatticeErrorCode.INVALID_ARGUMENT,
        `Override for ${normalized.name} declares dependencies, which an override cannot do.`,
        {
          fix: "Use a useValue or dependency-free factory/class — the replaced node's wiring comes from the graph, not from the override.",
        },
      )
    }

    const ids = new Set<string>()
    for (const visible of bindings.visibility.values()) {
      const id = visible.get(normalized.token)
      if (id !== undefined) ids.add(id)
    }

    if (ids.size === 0) {
      throw new LatticeError(
        LatticeErrorCode.UNRESOLVED_DEPENDENCY,
        `Override targets ${normalized.name}, which no module provides.`,
        { fix: "Overrides replace existing providers; register the token in a module first." },
      )
    }

    // Every node bound to the token is replaced: a token registered by two modules would
    // otherwise be overridden in one and real in the other, which is the worst kind of test.
    for (const id of ids) {
      const original = instances.get(id) as NormalizedProvider
      instances.set(id, { ...normalized, token: original.token, scope: original.scope })
      patched.set(id, {
        clearVariants: true,
        clearDependencies: normalized.kind === "value",
      })
    }
  }

  return Object.freeze({
    ...graph,
    providers: Object.freeze(
      graph.providers.map((node) => {
        const patch = patched.get(node.id)
        if (patch === undefined) return node
        return {
          ...node,
          ...(patch.clearVariants ? { variants: undefined } : {}),
          ...(patch.clearDependencies ? { dependencies: [] } : {}),
        }
      }),
    ),
  })
}

function resolveLogger(options: ApplicationOptions): Logger {
  if (options.logger !== undefined) return options.logger
  if (options.silent === true) return createNoopLogger()
  return createLogger({
    level: options.logLevel ?? "info",
    pretty: options.pretty ?? false,
    base: options.name === undefined ? {} : { service: options.name },
  })
}
