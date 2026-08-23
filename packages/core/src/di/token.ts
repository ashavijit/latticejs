declare const PHANTOM: unique symbol

const TOKEN_BRAND: unique symbol = Symbol.for("latticejs.token")

/** Any constructable class, usable directly as an injection token. */
export type Constructor<T = unknown> = new (...args: never[]) => T

/**
 * A typed injection key.
 *
 * Tokens carry their resolved type at compile time without existing at runtime as anything
 * more than an identity, which is what lets interfaces and non-class values participate in
 * dependency injection.
 */
export interface Token<T = unknown> {
  readonly [TOKEN_BRAND]: true
  readonly id: string
  readonly [PHANTOM]?: T
}

/** Anything accepted where a dependency is declared. */
export type InjectionToken<T = unknown> = Token<T> | Constructor<T> | string

/** Extracts the value type a token resolves to. */
export type Resolved<T> =
  T extends Token<infer V> ? V : T extends Constructor<infer V> ? V : unknown

let counter = 0

/**
 * Creates a typed injection token.
 *
 * Prefer a token over a bare string whenever the dependency has a meaningful type, and over
 * a class whenever consumers should depend on the interface rather than the implementation.
 *
 * @param description - Human-readable name, used in graph output and error messages.
 *
 * @example
 * ```ts
 * export const DATABASE_URL = token<string>("DATABASE_URL")
 * export const UserRepository = token<UserRepository>("UserRepository")
 * ```
 */
export function token<T>(description: string): Token<T> {
  counter += 1
  return Object.freeze({
    [TOKEN_BRAND]: true as const,
    id: `${description}#${counter}`,
    toString: () => `Token(${description})`,
  }) as Token<T>
}

/** Reports whether a value is a {@link Token} created by {@link token}. */
export function isToken(value: unknown): value is Token {
  return typeof value === "object" && value !== null && TOKEN_BRAND in value
}

/** Reports whether a value can be used as an injection token. */
export function isInjectionToken(value: unknown): value is InjectionToken {
  return typeof value === "string" || typeof value === "function" || isToken(value)
}

/**
 * Renders a token as the short, stable name used in graph node ids and error messages.
 *
 * The name is not guaranteed unique on its own; the graph qualifies it with the owning
 * module.
 */
export function tokenName(value: InjectionToken): string {
  if (typeof value === "string") return value
  if (typeof value === "function") return value.name || "AnonymousClass"
  return value.id.slice(0, value.id.lastIndexOf("#"))
}
