import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { isServiceDefinition, type ServiceDefinition } from "./define-service.js"
import { readDeclaredDeps, readInjectable } from "./injectable.js"
import { Scope } from "./scope.js"
import { type Constructor, type InjectionToken, isToken, tokenName } from "./token.js"

export interface ValueProvider<T = unknown> {
  provide: InjectionToken<T>
  useValue: T
}

export interface ClassProvider<T = unknown> {
  provide: InjectionToken<T>
  useClass: Constructor<T>
  scope?: Scope
  deps?: readonly InjectionToken[]
}

export interface FactoryProvider<T = unknown> {
  provide: InjectionToken<T>
  useFactory: (...deps: never[]) => T | Promise<T>
  inject?: readonly InjectionToken[]
  scope?: Scope
}

export interface ExistingProvider<T = unknown> {
  provide: InjectionToken<T>
  useExisting: InjectionToken<T>
}

/** Selects a case at bootstrap time, typically from the environment. */
export type ConditionSelector = () => string | undefined

export interface ConditionalProvider<T = unknown> {
  provide: InjectionToken<T>
  when: ConditionSelector
  cases: Record<string, Constructor<T> | ServiceDefinition<T>>
  /** Used when `when()` returns nothing or an unlisted value. */
  fallback?: Constructor<T> | ServiceDefinition<T>
}

/** One tenant's implementation of a token. Declared without `provide` — the outer token wins. */
export type TenantVariant<T> =
  | Constructor<T>
  | ServiceDefinition<T>
  | { useValue: T }
  | { useClass: Constructor<T>; deps?: readonly InjectionToken[] }
  | { useFactory: (...deps: never[]) => T | Promise<T>; inject?: readonly InjectionToken[] }

export interface TenantVariantProvider<T = unknown> {
  provide: InjectionToken<T>
  /** Tenant id to the implementation that serves it. */
  byTenant: Readonly<Record<string, TenantVariant<T>>>
  /** Implementation for every tenant without an explicit entry. */
  fallback?: TenantVariant<T>
  /** Lifetime of each variant instance. Defaults to {@link Scope.Tenant}. */
  scope?: Scope
}

/** Every accepted way of declaring a provider in a module. */
export type Provider<T = unknown> =
  | Constructor<T>
  | ServiceDefinition<T>
  | ValueProvider<T>
  | ClassProvider<T>
  | FactoryProvider<T>
  | ExistingProvider<T>
  | ConditionalProvider<T>
  | TenantVariantProvider<T>

export type ProviderKind = "value" | "class" | "factory" | "alias"

/** The single internal shape every provider form is lowered to. */
export interface NormalizedProvider {
  readonly token: InjectionToken
  readonly name: string
  readonly kind: ProviderKind
  readonly scope: Scope
  readonly deps: readonly InjectionToken[]
  readonly create: (deps: readonly unknown[]) => unknown
  readonly aliasOf: InjectionToken | undefined
  readonly implementation: string | undefined
  /**
   * The class this provider constructs, when there is one.
   *
   * Runtime-only: it is deliberately absent from the serializable graph. Transport packages
   * use it to read decorator metadata off controllers without core learning about routes.
   */
  readonly target: Constructor | undefined
}

function isObjectProvider(
  value: Provider,
): value is Exclude<Provider, Constructor | ServiceDefinition> {
  return typeof value === "object" && value !== null && "provide" in value
}

/** Reports whether a provider declares per-tenant implementations. */
export function isTenantVariantProvider(value: Provider): value is TenantVariantProvider {
  return typeof value === "object" && value !== null && "byTenant" in value
}

/**
 * Declares different business logic for different tenants behind one token.
 *
 * Every listed implementation becomes its own node in the Application Graph, and the token
 * resolves to the right one for whichever tenant the current unit of work belongs to. A
 * tenant with no entry gets `fallback`; without a fallback, resolving for that tenant is a
 * bootstrap-quality error rather than a silent default.
 *
 * @example
 * ```ts
 * providers: [
 *   tenantProvider({
 *     provide: PricingStrategy,
 *     fallback: StandardPricing,
 *     byTenant: {
 *       acme: NegotiatedPricing,
 *       globex: VolumePricing,
 *     },
 *   }),
 * ]
 * ```
 */
export function tenantProvider<T>(provider: TenantVariantProvider<T>): TenantVariantProvider<T> {
  return provider
}

function fromClass(
  target: Constructor,
  overrides: Partial<NormalizedProvider> = {},
): NormalizedProvider {
  const injectable = readInjectable(target)
  const deps = readDeclaredDeps(
    target,
    injectable?.deps === undefined ? {} : { deps: injectable.deps },
  )
  return {
    token: overrides.token ?? target,
    name: overrides.name ?? injectable?.name ?? target.name,
    kind: "class",
    scope: overrides.scope ?? injectable?.scope ?? Scope.Singleton,
    deps,
    create: (resolved) => new target(...(resolved as never[])),
    aliasOf: undefined,
    implementation: target.name,
    target,
  }
}

function fromDefinition(
  definition: ServiceDefinition,
  overrides: Partial<NormalizedProvider> = {},
): NormalizedProvider {
  return {
    token: overrides.token ?? definition,
    name: overrides.name ?? definition.name,
    kind: "factory",
    scope: overrides.scope ?? definition.scope,
    deps: definition.inject,
    create: (resolved) => definition.factory(...(resolved as never[])),
    aliasOf: undefined,
    implementation: definition.name,
    target: undefined,
  }
}

function selectCase<T>(provider: ConditionalProvider<T>): Constructor<T> | ServiceDefinition<T> {
  const key = provider.when()
  const chosen =
    key !== undefined && Object.hasOwn(provider.cases, key) ? provider.cases[key] : undefined
  const selected = chosen ?? provider.fallback

  if (selected === undefined) {
    const available = Object.keys(provider.cases).join(", ")
    throw new LatticeError(
      LatticeErrorCode.INVALID_PROVIDER,
      `Conditional provider for ${tokenName(provider.provide)} matched no case (selector returned ${key === undefined ? "undefined" : `"${key}"`}).`,
      {
        location: tokenName(provider.provide),
        fix: `Set the selector to one of: ${available} — or add a \`fallback\` to the provider.`,
        details: { available: Object.keys(provider.cases), selected: key ?? null },
      },
    )
  }

  return selected
}

/**
 * Lowers any provider form to the single internal representation used by the container and
 * the Application Graph.
 *
 * Conditional providers are resolved here, at bootstrap, so the graph reflects exactly what
 * the running application will use.
 *
 * @throws {LatticeError} When the provider shape is not recognised or a conditional
 * provider matches no case.
 */
export function normalizeProvider(provider: Provider): NormalizedProvider {
  if (typeof provider === "function") {
    return fromClass(provider as Constructor)
  }

  if (isServiceDefinition(provider)) {
    return fromDefinition(provider)
  }

  if (!isObjectProvider(provider)) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_PROVIDER,
      "Encountered a provider that is neither a class, a defineService() result, nor a `{ provide, ... }` object.",
      {
        fix: "Check the module's `providers` array for a stray value, a missing import, or a circular import that evaluated to undefined.",
        details: { received: describe(provider) },
      },
    )
  }

  const name = tokenName(provider.provide)

  if ("useValue" in provider) {
    const { useValue } = provider
    return {
      token: provider.provide,
      name,
      kind: "value",
      scope: Scope.Singleton,
      deps: [],
      create: () => useValue,
      aliasOf: undefined,
      implementation: undefined,
      target: undefined,
    }
  }

  if ("useClass" in provider) {
    const base = fromClass(provider.useClass, {
      token: provider.provide,
      name,
      ...(provider.scope === undefined ? {} : { scope: provider.scope }),
    })
    return provider.deps === undefined ? base : { ...base, deps: provider.deps }
  }

  if ("useFactory" in provider) {
    const { useFactory } = provider
    return {
      token: provider.provide,
      name,
      kind: "factory",
      scope: provider.scope ?? Scope.Singleton,
      deps: provider.inject ?? [],
      create: (resolved) => useFactory(...(resolved as never[])),
      aliasOf: undefined,
      implementation: useFactory.name || undefined,
      target: undefined,
    }
  }

  if ("useExisting" in provider) {
    const target = provider.useExisting
    return {
      token: provider.provide,
      name,
      kind: "alias",
      scope: Scope.Transient,
      deps: [target],
      create: (resolved) => resolved[0],
      aliasOf: target,
      implementation: tokenName(target),
      target: undefined,
    }
  }

  if ("when" in provider) {
    const selected = selectCase(provider)
    const overrides = { token: provider.provide, name }
    return isServiceDefinition(selected)
      ? fromDefinition(selected, overrides)
      : fromClass(selected, overrides)
  }

  if ("byTenant" in provider) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_PROVIDER,
      `tenantProvider() for ${name} reached the generic provider path.`,
      {
        location: name,
        fix: "Declare it directly in a module's `providers` array — the graph builder expands per-tenant variants and they cannot be nested inside another provider form.",
      },
    )
  }

  throw new LatticeError(
    LatticeErrorCode.INVALID_PROVIDER,
    `Provider for ${name} declares no strategy.`,
    {
      location: name,
      fix: "Add one of `useValue`, `useClass`, `useFactory`, `useExisting`, or `when`/`cases` to the provider object.",
    },
  )
}

/**
 * Lowers one tenant variant, binding it to a synthetic token so it never collides with the
 * dispatching token in the module's visibility map.
 *
 * @throws {LatticeError} When the variant shape is not recognised.
 */
export function normalizeVariant<T>(
  variant: TenantVariant<T>,
  variantToken: InjectionToken,
  name: string,
  scope: Scope,
): NormalizedProvider {
  if (typeof variant === "function") {
    return { ...fromClass(variant as Constructor, { token: variantToken, name, scope }), scope }
  }

  if (isServiceDefinition(variant)) {
    return { ...fromDefinition(variant, { token: variantToken, name, scope }), scope }
  }

  if (typeof variant === "object" && variant !== null) {
    if ("useValue" in variant) {
      return normalizeProvider({ provide: variantToken, useValue: variant.useValue })
    }
    if ("useClass" in variant) {
      return normalizeProvider({
        provide: variantToken,
        useClass: variant.useClass,
        scope,
        ...(variant.deps === undefined ? {} : { deps: variant.deps }),
      })
    }
    if ("useFactory" in variant) {
      return normalizeProvider({
        provide: variantToken,
        useFactory: variant.useFactory,
        scope,
        ...(variant.inject === undefined ? {} : { inject: variant.inject }),
      })
    }
  }

  throw new LatticeError(
    LatticeErrorCode.INVALID_PROVIDER,
    `Tenant variant "${name}" is not a class, a defineService() result, or a { useValue | useClass | useFactory } object.`,
    {
      location: name,
      fix: "Variants omit `provide` — the outer tenantProvider() token is what consumers inject.",
    },
  )
}

function describe(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (isToken(value)) return "token"
  return typeof value
}
