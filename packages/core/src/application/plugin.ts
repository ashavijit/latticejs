import type { Container } from "../di/container.js"
import type { GraphBindings } from "../graph/builder.js"
import type {
  ApplicationGraph,
  DependencyEdge,
  EventNode,
  QueueNode,
  RouteNode,
  WorkflowNode,
} from "../graph/nodes.js"
import type { Logger } from "../observability/logger.js"
import type { Transport } from "./transport.js"

/**
 * What a plugin may contribute while the graph is still mutable.
 *
 * This runs after the module tree is lowered and validated, but before the graph is frozen
 * and before any provider is constructed.
 */
export interface PluginSetupContext {
  readonly graph: ApplicationGraph
  readonly bindings: GraphBindings
  readonly logger: Logger
  /** Adds route nodes contributed by a transport package. */
  addRoutes(nodes: readonly RouteNode[]): void
  /** Adds event nodes contributed by a messaging package. */
  addEvents(nodes: readonly EventNode[]): void
  /** Adds workflow nodes contributed by an orchestration package. */
  addWorkflows(nodes: readonly WorkflowNode[]): void
  /** Adds queue nodes contributed by a jobs package. */
  addQueues(nodes: readonly QueueNode[]): void
  /** Adds edges between any nodes already in the graph. */
  addEdges(edges: readonly DependencyEdge[]): void
}

/**
 * What a plugin may do once the container exists and singletons are constructed.
 *
 * Transports bind their handlers here, resolving controller instances by graph id so the
 * request path never touches the container.
 */
export interface PluginStartContext {
  readonly graph: ApplicationGraph
  readonly bindings: GraphBindings
  readonly container: Container
  readonly logger: Logger
  /** Registers a transport for {@link Application.listen} to start. */
  addTransport(transport: Transport): void
  /** Registers a non-provider object that should receive lifecycle hooks. */
  addLifecycleListener(name: string, instance: unknown): void
}

/**
 * An extension that participates in bootstrap.
 *
 * A plugin is not a library wrapper: it contributes to the graph, registers providers and
 * health checks, and can add CLI commands, which is why a database integration ships as a
 * plugin rather than as something the user wires up by hand.
 */
export interface Plugin {
  readonly name: string
  setup?(context: PluginSetupContext): void | Promise<void>
  /**
   * Runs with the final, frozen graph — after every plugin's contributions are merged.
   *
   * The graph handed to `setup` is the pre-merge object and never escapes; anything keyed by
   * graph identity (the OpenAPI registry, devtools annotations) must use this hook. Called by
   * both `Application.create` and `Application.inspect`, so CLI inspection sees it too.
   */
  finalize?(graph: ApplicationGraph): void | Promise<void>
  start?(context: PluginStartContext): void | Promise<void>
  stop?(): void | Promise<void>
}

/**
 * Declares a plugin.
 *
 * @example
 * ```ts
 * export const redis = (options: RedisOptions) =>
 *   definePlugin({
 *     name: "redis",
 *     start({ container, addLifecycleListener }) {
 *       const client = createClient(options)
 *       addLifecycleListener("redis", {
 *         onApplicationBootstrap: () => client.connect(),
 *         onApplicationShutdown: () => client.quit(),
 *         onHealthCheck: () => client.ping().then(() => true),
 *       })
 *     },
 *   })
 * ```
 */
export function definePlugin(plugin: Plugin): Plugin {
  return plugin
}

/**
 * Produces a fresh plugin for each application.
 *
 * A plugin that holds per-application state — a routing table, a connection, a registry —
 * must be declared this way. A single shared instance would carry the first application's
 * state into the second, which surfaces as a frozen router or a closed connection the moment
 * anything boots the same module twice, as every test suite does.
 */
export type PluginFactory = () => Plugin

/** Normalizes either plugin form to an instance. */
export function instantiatePlugin(entry: Plugin | PluginFactory): Plugin {
  return typeof entry === "function" ? entry() : entry
}
