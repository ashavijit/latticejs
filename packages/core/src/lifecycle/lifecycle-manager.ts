import type { Container } from "../di/container.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { implementsHook, type LifecycleHook } from "./hooks.js"

export interface LifecycleListener {
  readonly name: string
  readonly instance: unknown
}

/**
 * Drives lifecycle hooks across every provider instance and every registered listener.
 *
 * Startup hooks run in dependency order (a provider's dependencies see the hook first);
 * shutdown hooks run in the exact reverse, so nothing is torn down while something that
 * depends on it is still running.
 */
export class LifecycleManager {
  readonly #container: Container
  readonly #listeners: LifecycleListener[] = []

  constructor(container: Container) {
    this.#container = container
  }

  /**
   * Registers a hook target that is not a provider.
   *
   * Plugins and transports use this so they participate in the same ordering as user code.
   */
  addListener(name: string, instance: unknown): void {
    this.#listeners.push({ name, instance })
  }

  /** Runs a hook across every instance in dependency order. */
  async run(hook: LifecycleHook, ...args: readonly unknown[]): Promise<void> {
    await this.#dispatch(await this.#targets(), hook, args)
  }

  /** Runs a hook across every instance in reverse dependency order. */
  async runReverse(hook: LifecycleHook, ...args: readonly unknown[]): Promise<void> {
    await this.#dispatch([...(await this.#targets())].reverse(), hook, args)
  }

  /**
   * Runs a hook and swallows failures, reporting them through `onFailure`.
   *
   * Used for shutdown and error-reporting hooks, where one broken listener must not prevent
   * the rest from running.
   */
  async runSafely(
    hook: LifecycleHook,
    onFailure: (name: string, error: unknown) => void,
    ...args: readonly unknown[]
  ): Promise<void> {
    for (const target of [...(await this.#targets())].reverse()) {
      if (!implementsHook(target.instance, hook)) continue
      try {
        await (target.instance[hook] as (...a: readonly unknown[]) => unknown)(...args)
      } catch (error) {
        onFailure(target.name, error)
      }
    }
  }

  async #targets(): Promise<readonly LifecycleListener[]> {
    const instances = await this.#container.instances()
    return [
      ...instances.map((entry) => ({ name: entry.node.name, instance: entry.instance })),
      ...this.#listeners,
    ]
  }

  async #dispatch(
    targets: readonly LifecycleListener[],
    hook: LifecycleHook,
    args: readonly unknown[],
  ): Promise<void> {
    for (const target of targets) {
      if (!implementsHook(target.instance, hook)) continue
      try {
        await (target.instance[hook] as (...a: readonly unknown[]) => unknown)(...args)
      } catch (error) {
        throw new LatticeError(
          LatticeErrorCode.LIFECYCLE_FAILED,
          `${target.name}.${hook}() failed: ${error instanceof Error ? error.message : String(error)}`,
          {
            location: target.name,
            fix: `Handle the failure inside ${target.name}.${hook}(), or let it fail fast intentionally — the application will not start while this hook throws.`,
            cause: error,
          },
        )
      }
    }
  }
}
