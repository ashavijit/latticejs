import type { Plugin, PluginFactory } from "../application/plugin.js"
import type { Provider } from "../di/provider.js"
import type { Constructor, InjectionToken } from "../di/token.js"

export interface ModuleOptions {
  /** Stable name used for graph ids. Defaults to the class name, lower-cased. */
  name?: string
  /** Modules whose exported providers become visible to this one. */
  imports?: readonly ModuleRef[]
  /** Providers owned by this module. Private unless listed in `exports`. */
  providers?: readonly Provider[]
  /**
   * Request handlers owned by this module.
   *
   * Core registers them as singleton providers and marks them in the graph; the transport
   * package reads that marking. Core itself never calls a controller.
   */
  controllers?: readonly Constructor[]
  /** The subset of `providers` and `controllers` other modules may resolve. */
  exports?: readonly InjectionToken[]
  /** When true, exports are visible application-wide without an explicit import. */
  global?: boolean
  /**
   * Marks the module as framework infrastructure.
   *
   * Internal modules and their providers are still fully present in the graph — they are
   * simply left out of the counts a developer sees at startup, so the summary reports the
   * application they wrote rather than the plumbing underneath it.
   */
  internal?: boolean
  /**
   * Extensions this module brings with it.
   *
   * A module that needs to contribute route or event nodes ships the plugin that does so,
   * rather than making every application remember to register it separately.
   */
  plugins?: readonly (Plugin | PluginFactory)[]
}

/** A module lowered to its canonical shape. */
export interface ModuleDefinition {
  readonly name: string
  readonly imports: readonly ModuleRef[]
  readonly providers: readonly Provider[]
  readonly controllers: readonly Constructor[]
  readonly exports: readonly InjectionToken[]
  readonly global: boolean
  readonly internal: boolean
  readonly plugins: readonly (Plugin | PluginFactory)[]
  /** The decorated class this definition came from, when the class form was used. */
  readonly source: Constructor | undefined
}

/** Either form of module reference accepted in an `imports` array. */
export type ModuleRef = ModuleDefinition | Constructor
