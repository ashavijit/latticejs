import type { Container } from "../di/container.js"
import { type Token, token } from "../di/token.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { ApplicationGraph } from "../graph/nodes.js"
import { defineModule } from "../module/define-module.js"
import type { ModuleDefinition } from "../module/types.js"
import type { Logger } from "../observability/logger.js"

/** The dependency injection container, injectable like any other provider. */
export const CONTAINER: Token<Container> = token<Container>("Container")

/** The application logger, already carrying the service name. */
export const LOGGER: Token<Logger> = token<Logger>("Logger")

/** The frozen Application Graph. */
export const APPLICATION_GRAPH: Token<ApplicationGraph> =
  token<ApplicationGraph>("ApplicationGraph")

/**
 * Late-bound references to runtime objects that cannot exist when the graph is built.
 *
 * Owned by {@link Application.create}, which populates it before the first provider is
 * constructed. Nothing outside the framework should hold one.
 */
export interface RuntimeRefs {
  container: Container | undefined
  logger: Logger | undefined
  graph: ApplicationGraph | undefined
}

/**
 * Builds the always-global module through which the runtime exposes itself.
 *
 * Without it, anything needing the container or the logger would have to reach for a module
 * singleton, which would put the framework outside its own graph.
 */
export function createRuntimeModule(refs: RuntimeRefs): ModuleDefinition {
  return defineModule({
    name: "lattice",
    global: true,
    internal: true,
    providers: [
      { provide: CONTAINER, useFactory: () => requireRef(refs.container, "Container") },
      { provide: LOGGER, useFactory: () => requireRef(refs.logger, "Logger") },
      { provide: APPLICATION_GRAPH, useFactory: () => requireRef(refs.graph, "ApplicationGraph") },
    ],
    exports: [CONTAINER, LOGGER, APPLICATION_GRAPH],
  })
}

function requireRef<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new LatticeError(
      LatticeErrorCode.NOT_STARTED,
      `${name} was injected before the runtime finished starting.`,
      {
        fix: "Move the work into onApplicationBootstrap() — provider factories run before the runtime is fully wired.",
      },
    )
  }
  return value
}
