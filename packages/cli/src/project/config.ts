import { isModuleDefinition, type ModuleRef, readModuleDefinition } from "@latticejs/core"

export interface LatticeConfig {
  /**
   * The application's root module, or a loader for it.
   *
   * A loader is preferred: it defers importing the application until a command actually needs
   * the graph, so `lattice --help` does not pay for your dependency tree.
   */
  root: ModuleRef | (() => ModuleRef | Promise<ModuleRef>)
  /** Entry file started by `lattice dev` and `lattice start`. */
  entry?: string
  /** Where `lattice build` writes its artifacts. Defaults to `dist`. */
  outDir?: string
  /** Paths `lattice dev` watches. Defaults to `["src"]`. */
  watch?: readonly string[]
  /** Extra directories `lattice generate` writes into. Defaults to `src`. */
  sourceDir?: string
  /** Refuse to build while any graph warning is present. */
  strict?: boolean
}

/**
 * Declares a project's CLI configuration.
 *
 * @example
 * ```ts
 * // lattice.config.ts
 * import { defineLatticeConfig } from "@latticejs/cli"
 *
 * export default defineLatticeConfig({
 *   entry: "src/main.ts",
 *   root: () => import("./src/app.module.js").then((m) => m.AppModule),
 * })
 * ```
 */
export function defineLatticeConfig(config: LatticeConfig): LatticeConfig {
  return config
}

/**
 * Resolves the root module, awaiting a loader when one was given.
 *
 * A `@Module` class and a loader function are both callable, so the two are told apart by
 * asking core whether the value is actually a module — guessing from `prototype` would
 * misread `function () { return AppModule }` as a module class.
 */
export async function resolveRoot(config: LatticeConfig): Promise<ModuleRef> {
  const { root } = config
  if (isModuleRef(root)) return root
  return (root as () => ModuleRef | Promise<ModuleRef>)()
}

/** Reports whether a value is a module rather than a loader for one. */
export function isModuleRef(value: unknown): value is ModuleRef {
  if (isModuleDefinition(value)) return true
  return typeof value === "function" && readModuleDefinition(value) !== undefined
}
