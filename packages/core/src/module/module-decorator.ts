import type { Constructor } from "../di/token.js"
import "../metadata/symbol.js"
import { createModuleDefinition } from "./define-module.js"
import type { ModuleDefinition, ModuleOptions } from "./types.js"

const registry = new WeakMap<object, ModuleDefinition>()

/**
 * Marks a class as a module.
 *
 * The class itself is never instantiated; it exists only as a stable identity for the
 * module definition, which is why the decorated and `defineModule()` forms produce
 * identical graph nodes.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [DatabaseModule],
 *   providers: [UserService],
 *   controllers: [UserController],
 *   exports: [UserService],
 * })
 * class UserModule {}
 * ```
 */
export function Module(
  options: ModuleOptions = {},
): (value: Constructor, context: ClassDecoratorContext) => void {
  return function decorate(value: Constructor, _context: ClassDecoratorContext): void {
    registry.set(value, createModuleDefinition(value, options))
  }
}

/** Reads the definition attached to a `@Module` class. */
export function readModuleDefinition(target: object): ModuleDefinition | undefined {
  return registry.get(target)
}
