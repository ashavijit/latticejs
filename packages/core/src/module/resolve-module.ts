import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { isModuleDefinition } from "./define-module.js"
import { readModuleDefinition } from "./module-decorator.js"
import type { ModuleDefinition, ModuleRef } from "./types.js"

/**
 * Normalizes either module form to a definition.
 *
 * @throws {LatticeError} When the reference is not a module, which in practice almost
 * always means a missing `@Module` decorator or a circular import.
 */
export function resolveModule(ref: ModuleRef, importedBy?: string): ModuleDefinition {
  if (isModuleDefinition(ref)) return ref

  if (typeof ref === "function") {
    const definition = readModuleDefinition(ref)
    if (definition !== undefined) return definition

    throw new LatticeError(
      LatticeErrorCode.UNKNOWN_MODULE,
      `${ref.name} is used as a module but is not decorated with @Module.`,
      {
        location: importedBy === undefined ? ref.name : `${importedBy} -> ${ref.name}`,
        fix: `Add \`@Module({ ... })\` to ${ref.name}, or export it with defineModule({ name: "..." }).`,
      },
    )
  }

  throw new LatticeError(
    LatticeErrorCode.UNKNOWN_MODULE,
    "An entry in an `imports` array is not a module.",
    {
      ...(importedBy === undefined ? {} : { location: importedBy }),
      fix: "Check for a circular import between module files — the imported binding evaluates to undefined at decoration time.",
      details: { received: ref === null ? "null" : typeof ref },
    },
  )
}
