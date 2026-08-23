import type { ProviderKind } from "../di/provider.js"
import type { Scope } from "../di/scope.js"

/** Bumped whenever the serialized graph shape changes in a way tools must notice. */
export const GRAPH_VERSION = 1

/** Whether other modules may resolve a provider. */
export type Visibility = "public" | "internal"

/** What a provider is for. Transport packages read `controller` off the graph. */
export type ProviderRole = "provider" | "controller"

export interface ModuleNode {
  readonly id: string
  readonly name: string
  readonly global: boolean
  /** Framework infrastructure rather than application code. */
  readonly internal: boolean
  readonly imports: readonly string[]
  readonly providers: readonly string[]
  readonly controllers: readonly string[]
  readonly exports: readonly string[]
}

/**
 * Per-tenant implementations of one token.
 *
 * Every variant is a real node in the graph, so `lattice graph` shows exactly which code
 * runs for which customer and nothing is decided by hidden runtime branching.
 */
export interface VariantMap {
  /** Tenant id to the provider id that serves it. */
  readonly byTenant: Readonly<Record<string, string>>
  /** Provider id used for tenants with no explicit variant. */
  readonly fallback: string | undefined
}

export interface ProviderNode {
  readonly id: string
  readonly name: string
  readonly module: string
  readonly kind: ProviderKind
  readonly scope: Scope
  readonly visibility: Visibility
  readonly role: ProviderRole
  readonly implementation: string | undefined
  /** Ids of the providers this one is constructed from, in constructor-argument order. */
  readonly dependencies: readonly string[]
  /** Framework infrastructure rather than application code. */
  readonly internal: boolean
  /** Present when this node dispatches to a per-tenant implementation. */
  readonly variants: VariantMap | undefined
  /** The tenant this node serves, when it is itself a variant. */
  readonly variantOf: string | undefined
}

export interface RouteNode {
  readonly id: string
  readonly method: string
  readonly path: string
  readonly module: string
  readonly controller: string | undefined
  readonly handler: string
  readonly contracts: {
    readonly params?: string
    readonly query?: string
    readonly body?: string
    readonly response?: string
  }
}

export interface EventNode {
  readonly id: string
  readonly name: string
  readonly module: string
  readonly producers: readonly string[]
  readonly consumers: readonly string[]
}

export interface WorkflowNode {
  readonly id: string
  readonly name: string
  readonly module: string
  /** Step names in execution order. */
  readonly steps: readonly string[]
  /** Event name that starts a run automatically, or null for manual starts only. */
  readonly trigger: string | null
}

export interface QueueNode {
  readonly id: string
  readonly name: string
  readonly module: string
  /** Workers subscribed to this queue. */
  readonly workers: number
}

export type EdgeKind = "provides" | "imports" | "handles" | "emits" | "consumes" | "triggers"

export interface DependencyEdge {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly kind: EdgeKind
}

/**
 * The complete, serializable description of an application.
 *
 * Every framework surface reads this one structure: the container wires from it, the CLI
 * renders it, `lattice doctor` validates it, and OpenAPI is generated from it. It contains
 * no functions and no class references, so it round-trips through JSON unchanged.
 */
export interface ApplicationGraph {
  readonly version: number
  readonly root: string
  readonly modules: readonly ModuleNode[]
  readonly providers: readonly ProviderNode[]
  readonly routes: readonly RouteNode[]
  readonly events: readonly EventNode[]
  readonly workflows: readonly WorkflowNode[]
  readonly queues: readonly QueueNode[]
  readonly dependencies: readonly DependencyEdge[]
}

/** Builds the stable id for a module node. */
export function moduleId(name: string): string {
  return `module:${name}`
}

/** Builds the stable id for a provider node. */
export function providerId(moduleName: string, providerName: string): string {
  return `provider:${moduleName}/${providerName}`
}

/** Builds the stable id for a route node. */
export function routeId(method: string, path: string): string {
  return `route:${method.toUpperCase()} ${path}`
}

/** Builds the stable id for an event node. */
export function eventId(name: string): string {
  return `event:${name}`
}

/** Builds the stable id for a workflow node. */
export function workflowId(name: string): string {
  return `workflow:${name}`
}

/** Builds the stable id for a queue node. */
export function queueId(name: string): string {
  return `queue:${name}`
}
