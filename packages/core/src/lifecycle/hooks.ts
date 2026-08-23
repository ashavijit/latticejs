import type { ApplicationGraph } from "../graph/nodes.js"

/**
 * Runs once configuration is loaded and validated, before any provider is constructed.
 *
 * The only hook that can still influence what the container builds.
 */
export interface OnConfigLoaded {
  onConfigLoaded(config: Readonly<Record<string, unknown>>): void | Promise<void>
}

/**
 * Runs after the graph is built and validated but before it is frozen.
 *
 * Plugins contribute route and event nodes here. Mutating the graph after this point throws.
 */
export interface OnGraphReady {
  onGraphReady(graph: ApplicationGraph): void | Promise<void>
}

/** Runs once the owning module's providers are constructed, in dependency order. */
export interface OnModuleInit {
  onModuleInit(): void | Promise<void>
}

/** Runs after every module in the application has initialised. */
export interface OnModuleReady {
  onModuleReady(): void | Promise<void>
}

/** Runs after all modules initialise, before transports bind. */
export interface OnApplicationBootstrap {
  onApplicationBootstrap(): void | Promise<void>
}

/** Runs after transports bind but before the readiness probe reports healthy. */
export interface OnApplicationListen {
  onApplicationListen(addresses: readonly string[]): void | Promise<void>
}

/** Runs once the application is fully ready to serve traffic. */
export interface OnApplicationReady {
  onApplicationReady(): void | Promise<void>
}

/**
 * Runs at the very start of shutdown, before transports stop accepting connections.
 *
 * Use it to flip readiness to unhealthy so load balancers drain the instance first.
 */
export interface BeforeApplicationShutdown {
  beforeApplicationShutdown(signal?: string): void | Promise<void>
}

/** Runs after in-flight work drains, in reverse module order. */
export interface OnModuleDestroy {
  onModuleDestroy(): void | Promise<void>
}

/** Runs last, after every module is destroyed. */
export interface OnApplicationShutdown {
  onApplicationShutdown(signal?: string): void | Promise<void>
}

/**
 * Runs whenever an error escapes a request, an event handler, or a workflow step.
 *
 * Reporting only — throwing from this hook is swallowed and logged.
 */
export interface OnApplicationError {
  onApplicationError(
    error: unknown,
    context?: Readonly<Record<string, unknown>>,
  ): void | Promise<void>
}

/** Contributes a check to the readiness probe without registering it manually. */
export interface OnHealthCheck {
  onHealthCheck(): boolean | Promise<boolean>
}

/** Released when the owning request or tenant scope ends. */
export interface Disposable {
  dispose(): void | Promise<void>
}

/**
 * Every lifecycle method the framework calls on a provider instance, in startup order.
 *
 * Shutdown hooks run in the reverse of the order listed here.
 */
export const LIFECYCLE_HOOKS = [
  "onConfigLoaded",
  "onGraphReady",
  "onModuleInit",
  "onApplicationBootstrap",
  "onModuleReady",
  "onApplicationListen",
  "onApplicationReady",
  "beforeApplicationShutdown",
  "onModuleDestroy",
  "onApplicationShutdown",
  "onApplicationError",
  "onHealthCheck",
  "dispose",
] as const

export type LifecycleHook = (typeof LIFECYCLE_HOOKS)[number]

/** Hooks that run during startup, in the order they fire. */
export const STARTUP_HOOKS = [
  "onConfigLoaded",
  "onGraphReady",
  "onModuleInit",
  "onApplicationBootstrap",
  "onModuleReady",
  "onApplicationListen",
  "onApplicationReady",
] as const satisfies readonly LifecycleHook[]

/** Hooks that run during shutdown, in the order they fire. */
export const SHUTDOWN_HOOKS = [
  "beforeApplicationShutdown",
  "onModuleDestroy",
  "onApplicationShutdown",
] as const satisfies readonly LifecycleHook[]

/** Narrows an instance to one that implements a given lifecycle hook. */
export function implementsHook<H extends LifecycleHook>(
  instance: unknown,
  hook: H,
): instance is Record<H, (...args: never[]) => unknown> {
  return (
    typeof instance === "object" &&
    instance !== null &&
    typeof (instance as Record<string, unknown>)[hook] === "function"
  )
}
