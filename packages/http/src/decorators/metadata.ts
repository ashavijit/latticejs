import { getMetadata, type MetadataCarrier, metadataKey, setMetadata } from "@latticejs/core"
import type { RouteContract } from "../contract/route-contract.js"
import type { NamedStage } from "../pipeline/stage.js"

/** One handler method, as described by the decorators applied to it. */
export interface RouteMetadata {
  method: string
  path: string
  handlerName: string
  stages: NamedStage[]
  statusCode: number | undefined
  contract: RouteContract | undefined
}

/** A controller class, as described by the decorators applied to it. */
export interface ControllerMetadata {
  readonly prefix: string
  readonly routes: readonly RouteMetadata[]
  readonly stages: readonly NamedStage[]
}

const ROUTES = metadataKey<Record<string, RouteMetadata>>("http.routes")
const CLASS_STAGES = metadataKey<NamedStage[]>("http.classStages")

/**
 * Returns the mutable route record for a handler, creating it on first touch.
 *
 * Method decorators run in source order and there is no guarantee which of `@Get()`,
 * `@Use()` and `@HttpCode()` a developer writes first, so every one of them contributes to
 * the same record rather than replacing it.
 *
 * Records are copied off an inherited metadata bag before being written to, so decorating a
 * subclass never mutates the base class's routes.
 */
export function routeRecord(carrier: MetadataCarrier, handlerName: string): RouteMetadata {
  const bag = carrier.metadata
  if (bag === undefined) {
    return {
      method: "",
      path: "",
      handlerName,
      stages: [],
      statusCode: undefined,
      contract: undefined,
    }
  }

  const owned = Object.hasOwn(bag, ROUTES.symbol)
  const inherited = getMetadata(carrier, ROUTES) ?? {}
  let routes: Record<string, RouteMetadata>

  if (owned) {
    routes = inherited as Record<string, RouteMetadata>
  } else {
    routes = {}
    for (const [key, entry] of Object.entries(inherited)) {
      routes[key] = { ...entry, stages: [...entry.stages] }
    }
    setMetadata(carrier, ROUTES, routes)
  }

  const existing = routes[handlerName]
  if (existing !== undefined) return existing

  const created: RouteMetadata = {
    method: "",
    path: "",
    handlerName,
    stages: [],
    statusCode: undefined,
    contract: undefined,
  }
  routes[handlerName] = created
  return created
}

/** Every route record written by method decorators on a class. */
export function readRoutes(carrier: MetadataCarrier): readonly RouteMetadata[] {
  return Object.values(getMetadata(carrier, ROUTES) ?? {}).filter((route) => route.method !== "")
}

/** Adds a stage that applies to every route on the class. */
export function pushClassStage(carrier: MetadataCarrier, stage: NamedStage): void {
  const bag = carrier.metadata
  if (bag === undefined) return

  const owned = Object.hasOwn(bag, CLASS_STAGES.symbol)
  const inherited = getMetadata(carrier, CLASS_STAGES) ?? []
  const stages = owned ? inherited : [...inherited]

  stages.push(stage)
  if (!owned) setMetadata(carrier, CLASS_STAGES, stages)
}

/** Stages declared with `@Use` at class level. */
export function readClassStages(carrier: MetadataCarrier): readonly NamedStage[] {
  return getMetadata(carrier, CLASS_STAGES) ?? []
}

const controllers = new WeakMap<object, ControllerMetadata>()

/** Records the finished description of a controller class. */
export function registerController(target: object, metadata: ControllerMetadata): void {
  controllers.set(target, metadata)
}

/** Reads the description of a controller class, if it has one. */
export function readController(target: object): ControllerMetadata | undefined {
  return controllers.get(target)
}
