import { METADATA_SYMBOL } from "./symbol.js"

declare const PHANTOM: unique symbol

/** The shared bag that standard decorators on the same class write into. */
export type MetadataBag = Record<PropertyKey, unknown>

/** Minimal shape common to every standard decorator context. */
export interface MetadataCarrier {
  metadata?: MetadataBag | undefined
}

/**
 * A typed key into decorator metadata.
 *
 * Packages outside `@latticejs/core` declare their own keys — `@latticejs/http` owns the
 * route key, `@latticejs/events` owns the handler key — so core never learns about them.
 */
export interface MetadataKey<T> {
  readonly symbol: symbol
  readonly description: string
  /**
   * Binds the value type to the key.
   *
   * Without it the type parameter is phantom, and every `MetadataKey` becomes structurally
   * identical — which would let a route key read back a list of stages with no complaint.
   */
  readonly [PHANTOM]?: T
}

/**
 * Declares a namespaced metadata key.
 *
 * @param description - Dotted name, conventionally `<package>.<concept>`.
 *
 * @example
 * ```ts
 * export const ROUTES = metadataKey<RouteMetadata[]>("http.routes")
 * ```
 */
export function metadataKey<T>(description: string): MetadataKey<T> {
  return Object.freeze({ symbol: Symbol.for(`latticejs.metadata.${description}`), description })
}

/** Reads a metadata entry from a decorator context, if one was written. */
export function getMetadata<T>(carrier: MetadataCarrier, key: MetadataKey<T>): T | undefined {
  return carrier.metadata?.[key.symbol] as T | undefined
}

/** Writes a metadata entry into a decorator context, replacing any previous value. */
export function setMetadata<T>(carrier: MetadataCarrier, key: MetadataKey<T>, value: T): void {
  if (carrier.metadata === undefined) return
  carrier.metadata[key.symbol] = value
}

/**
 * Appends to a metadata array, creating it on first write.
 *
 * Entries inherited from a decorated base class are copied before appending, so a subclass
 * never mutates its parent's array.
 */
export function pushMetadata<T>(carrier: MetadataCarrier, key: MetadataKey<T>, value: T): void {
  if (carrier.metadata === undefined) return
  const own = Object.getOwnPropertyDescriptor(carrier.metadata, key.symbol)
  const inherited = (carrier.metadata[key.symbol] as T[] | undefined) ?? []
  const list = own === undefined ? [...inherited] : (own.value as T[])
  list.push(value)
  carrier.metadata[key.symbol] = list
}

/** Reads a metadata entry directly off a decorated class. */
export function readClassMetadata<T>(target: object, key: MetadataKey<T>): T | undefined {
  const bag = (target as Record<symbol, MetadataBag | undefined>)[METADATA_SYMBOL]
  return bag?.[key.symbol] as T | undefined
}
