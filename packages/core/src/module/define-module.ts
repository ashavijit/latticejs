import type { Constructor } from "../di/token.js"
import type { ModuleDefinition, ModuleOptions } from "./types.js"

const MODULE_BRAND: unique symbol = Symbol.for("latticejs.module-definition")

/**
 * Declares a module without decorators.
 *
 * @example
 * ```ts
 * export const UserModule = defineModule({
 *   name: "users",
 *   imports: [DatabaseModule],
 *   providers: [UserService, UserRepository],
 *   controllers: [UserController],
 *   exports: [UserService],
 * })
 * ```
 */
export function defineModule(options: ModuleOptions & { name: string }): ModuleDefinition {
  return Object.freeze({
    [MODULE_BRAND]: true,
    name: options.name,
    imports: options.imports ?? [],
    providers: options.providers ?? [],
    controllers: options.controllers ?? [],
    exports: options.exports ?? [],
    global: options.global ?? false,
    internal: options.internal ?? false,
    plugins: options.plugins ?? [],
    source: undefined,
  }) as ModuleDefinition
}

/** Builds a definition on behalf of the `@Module` decorator. */
export function createModuleDefinition(
  source: Constructor,
  options: ModuleOptions,
): ModuleDefinition {
  return Object.freeze({
    [MODULE_BRAND]: true,
    name: options.name ?? defaultName(source.name),
    imports: options.imports ?? [],
    providers: options.providers ?? [],
    controllers: options.controllers ?? [],
    exports: options.exports ?? [],
    global: options.global ?? false,
    internal: options.internal ?? false,
    plugins: options.plugins ?? [],
    source,
  }) as ModuleDefinition
}

/** Reports whether a value is a module definition. */
export function isModuleDefinition(value: unknown): value is ModuleDefinition {
  return typeof value === "object" && value !== null && MODULE_BRAND in value
}

function defaultName(className: string): string {
  const stripped = className.endsWith("Module") ? className.slice(0, -"Module".length) : className
  const name = stripped.length === 0 ? className : stripped
  return name.charAt(0).toLowerCase() + name.slice(1)
}
