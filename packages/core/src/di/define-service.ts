import { Scope } from "./scope.js"
import { type InjectionToken, type Resolved, type Token, token } from "./token.js"

/** Maps a tuple of tokens to the tuple of values they resolve to. */
export type ResolvedTuple<D extends readonly InjectionToken[]> = {
  -readonly [K in keyof D]: Resolved<D[K]>
}

export interface ServiceDefinitionOptions<T, D extends readonly InjectionToken[]> {
  /** Name used in graph output, error messages and devtools. */
  name: string
  /** Lifetime of the instance. Defaults to {@link Scope.Singleton}. */
  scope?: Scope
  /** Positional dependencies passed to `factory` in declaration order. */
  inject?: D
  /** Builds the service. May be async; the container awaits it once per scope instance. */
  factory: (...deps: ResolvedTuple<D>) => T | Promise<T>
}

/**
 * A service declared without decorators.
 *
 * The definition doubles as its own injection token, so consumers depend on the exported
 * constant directly.
 */
export interface ServiceDefinition<T = unknown> extends Token<T> {
  readonly name: string
  readonly scope: Scope
  readonly inject: readonly InjectionToken[]
  readonly factory: (...deps: never[]) => T | Promise<T>
}

const SERVICE_BRAND: unique symbol = Symbol.for("latticejs.service-definition")

/**
 * Declares a service without decorators or classes.
 *
 * Produces exactly the same graph nodes as the decorated form, so the two styles are
 * interchangeable within a single application.
 *
 * @example
 * ```ts
 * export const UserService = defineService({
 *   name: "UserService",
 *   inject: [UserRepository],
 *   factory: (repo) => ({
 *     getUser: (id: string) => repo.findById(id),
 *   }),
 * })
 * ```
 */
export function defineService<T, const D extends readonly InjectionToken[] = []>(
  options: ServiceDefinitionOptions<T, D>,
): ServiceDefinition<T> {
  const base = token<T>(options.name)
  return Object.freeze({
    ...base,
    [SERVICE_BRAND]: true,
    name: options.name,
    scope: options.scope ?? Scope.Singleton,
    inject: options.inject ?? [],
    factory: options.factory as (...deps: never[]) => T | Promise<T>,
  }) as ServiceDefinition<T>
}

/** Reports whether a value was produced by {@link defineService}. */
export function isServiceDefinition(value: unknown): value is ServiceDefinition {
  return typeof value === "object" && value !== null && SERVICE_BRAND in value
}
