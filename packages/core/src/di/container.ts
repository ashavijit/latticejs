import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { GraphBindings } from "../graph/builder.js"
import type { ApplicationGraph, ProviderNode } from "../graph/nodes.js"
import { implementsHook } from "../lifecycle/hooks.js"
import type { NormalizedProvider } from "./provider.js"
import { Scope } from "./scope.js"
import { type InjectionToken, type Resolved, tokenName } from "./token.js"

export interface ResolveOptions {
  /** Resolve using a specific module's visibility instead of the root module's. */
  module?: string
  /** Resolve inside an active request or tenant scope instead of the root scope. */
  scope?: ScopeState
}

interface ScopeState {
  readonly kind: Scope
  readonly cache: Map<string, Promise<unknown>>
  readonly disposables: unknown[]
  readonly parent: ScopeState | undefined
  readonly tenantId: string | undefined
}

/**
 * Resolves providers against a validated Application Graph.
 *
 * The container never inspects classes or decorators: everything it needs was lowered into
 * the graph at build time, so resolution is a map lookup and a constructor call.
 */
export class Container {
  readonly #graph: ApplicationGraph
  readonly #bindings: GraphBindings
  readonly #nodes: Map<string, ProviderNode>
  readonly #root: ScopeState
  readonly #moduleScopes = new Map<string, ScopeState>()
  #disposed = false

  constructor(graph: ApplicationGraph, bindings: GraphBindings) {
    this.#graph = graph
    this.#bindings = bindings
    this.#nodes = new Map(graph.providers.map((node) => [node.id, node]))
    this.#root = {
      kind: Scope.Singleton,
      cache: new Map(),
      disposables: [],
      parent: undefined,
      tenantId: undefined,
    }
  }

  /** The graph this container was built from. */
  get graph(): ApplicationGraph {
    return this.#graph
  }

  /**
   * Resolves a token to its instance.
   *
   * @param token - Class, `token()` result, `defineService()` result, or string key.
   * @param options - Resolve through a specific module's visibility.
   *
   * @throws {LatticeError} When the token is not visible from the resolving module, or when
   * a request- or tenant-scoped provider is resolved outside an active scope.
   */
  async resolve<T extends InjectionToken>(
    token: T,
    options: ResolveOptions = {},
  ): Promise<Resolved<T>> {
    const id = this.#lookup(token, options.module)
    return (await this.#instantiate(id, options.scope ?? this.#root, ROOT_STACK)) as Resolved<T>
  }

  /** Resolves a provider by its graph id. Used by transports that bound at build time. */
  async resolveById<T = unknown>(id: string, scope: ScopeState = this.#root): Promise<T> {
    return (await this.#instantiate(id, scope, ROOT_STACK)) as T
  }

  /**
   * Opens a request scope.
   *
   * Every request-scoped provider resolved through the returned handle is cached for its
   * lifetime and disposed when {@link Container.closeScope} is called.
   */
  createRequestScope(parent?: ScopeState): ScopeState {
    return {
      kind: Scope.Request,
      cache: new Map(),
      disposables: [],
      parent: parent ?? this.#root,
      tenantId: parent?.tenantId,
    }
  }

  /** Opens a tenant scope, which request scopes may be nested inside. */
  createTenantScope(tenantId: string): ScopeState {
    return {
      kind: Scope.Tenant,
      cache: new Map(),
      disposables: [],
      parent: this.#root,
      tenantId,
    }
  }

  /** Disposes every instance created in a scope, in reverse creation order. */
  async closeScope(scope: ScopeState): Promise<void> {
    const errors: unknown[] = []
    if (scope.disposables.length > 0) {
      const toDispose = [...scope.disposables].reverse()
      scope.disposables.length = 0
      for (const instance of toDispose) {
        if (implementsHook(instance, "dispose")) {
          try {
            await instance.dispose()
          } catch (error) {
            errors.push(error)
          }
        }
      }
    }
    if (scope.cache.size > 0) scope.cache.clear()
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) {
      throw new AggregateError(errors, `${errors.length} resources failed during scope disposal.`)
    }
  }

  /** Eagerly constructs every singleton and module-scoped provider, in dependency order. */
  async instantiateEager(): Promise<void> {
    for (const node of this.#graph.providers) {
      if (node.variants !== undefined || node.variantOf !== undefined) continue
      if (node.scope === Scope.Singleton || node.scope === Scope.Module) {
        await this.#instantiate(node.id, this.#root, ROOT_STACK)
      }
    }
  }

  /** Every instance the container has created so far, in topological dependency order. */
  async instances(): Promise<readonly { node: ProviderNode; instance: unknown }[]> {
    const ordered: ProviderNode[] = []
    const visited = new Set<string>()

    const visit = (node: ProviderNode): void => {
      if (visited.has(node.id)) return
      visited.add(node.id)
      for (const depId of node.dependencies) {
        const dep = this.#nodes.get(depId)
        if (dep !== undefined) visit(dep)
      }
      ordered.push(node)
    }

    for (const node of this.#graph.providers) visit(node)

    const result: { node: ProviderNode; instance: unknown }[] = []
    for (const node of ordered) {
      const cached = this.#cacheFor(node, this.#root)?.get(node.id)
      if (cached !== undefined) result.push({ node, instance: await cached })
    }
    return result
  }

  /** Disposes the application scope and every module scope. */
  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    const errors: unknown[] = []
    for (const scope of this.#moduleScopes.values()) {
      try {
        await this.closeScope(scope)
      } catch (error) {
        if (error instanceof AggregateError) errors.push(...error.errors)
        else errors.push(error)
      }
    }
    this.#moduleScopes.clear()
    try {
      await this.closeScope(this.#root)
    } catch (error) {
      if (error instanceof AggregateError) errors.push(...error.errors)
      else errors.push(error)
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        `${errors.length} resources failed during container disposal.`,
      )
    }
  }

  #lookup(token: InjectionToken, moduleName?: string): string {
    const name = moduleName ?? this.#bindings.rootModule
    const visible = this.#bindings.visibility.get(name)

    if (visible === undefined) {
      throw new LatticeError(
        LatticeErrorCode.UNKNOWN_MODULE,
        `No module named "${name}" exists in this application.`,
        {
          fix: `Use one of: ${[...this.#bindings.visibility.keys()].join(", ")}.`,
        },
      )
    }

    const id = visible.get(token)
    if (id !== undefined) return id

    const owner = this.#findOwner(token)
    throw new LatticeError(
      LatticeErrorCode.UNRESOLVED_DEPENDENCY,
      `${tokenName(token)} is not visible from module "${name}".`,
      {
        location: `module:${name}`,
        fix:
          owner === undefined
            ? `Register ${tokenName(token)} in a module's \`providers\` array.`
            : `Module "${owner}" provides it but does not export it — add it to that module's \`exports\`, or resolve with { module: "${owner}" } in a test.`,
      },
    )
  }

  #findOwner(token: InjectionToken): string | undefined {
    for (const [name, visible] of this.#bindings.visibility) {
      const id = visible.get(token)
      if (id !== undefined && this.#nodes.get(id)?.module === `module:${name}`) return name
    }
    return undefined
  }

  #cacheFor(node: ProviderNode, scope: ScopeState): Map<string, Promise<unknown>> | undefined {
    switch (node.scope) {
      case Scope.Transient:
        return undefined
      case Scope.Singleton:
        return this.#root.cache
      case Scope.Module:
        return this.#moduleScope(node.module).cache
      case Scope.Tenant:
      case Scope.Request:
        return this.#findScope(scope, node.scope)?.cache
    }
  }

  #moduleScope(moduleId: string): ScopeState {
    const existing = this.#moduleScopes.get(moduleId)
    if (existing !== undefined) return existing
    const created: ScopeState = {
      kind: Scope.Module,
      cache: new Map(),
      disposables: [],
      parent: this.#root,
      tenantId: undefined,
    }
    this.#moduleScopes.set(moduleId, created)
    return created
  }

  #findScope(from: ScopeState, kind: Scope): ScopeState | undefined {
    let current: ScopeState | undefined = from
    while (current !== undefined) {
      if (current.kind === kind) return current
      current = current.parent
    }
    return undefined
  }

  #instantiate(id: string, scope: ScopeState, stack: readonly string[]): Promise<unknown> {
    const node = this.#nodes.get(id)
    const provider = this.#bindings.instances.get(id)

    if (node === undefined || provider === undefined) {
      throw new LatticeError(
        LatticeErrorCode.UNRESOLVED_DEPENDENCY,
        `No provider is bound to graph id "${id}".`,
        { fix: "Rebuild the application graph — this indicates a stale build artifact." },
      )
    }

    if (node.variants !== undefined) {
      const tenantId = this.#findScope(scope, Scope.Tenant)?.tenantId
      const target =
        (tenantId !== undefined && Object.hasOwn(node.variants.byTenant, tenantId)
          ? node.variants.byTenant[tenantId]
          : undefined) ?? node.variants.fallback

      if (target === undefined) {
        throw new LatticeError(
          LatticeErrorCode.UNRESOLVED_DEPENDENCY,
          tenantId === undefined
            ? `${node.name} has per-tenant implementations but was resolved outside a tenant scope.`
            : `${node.name} has no implementation for tenant "${tenantId}".`,
          {
            location: id,
            fix:
              tenantId === undefined
                ? "Resolve it inside a request that carries a tenant, or give the tenantProvider() a `fallback`."
                : `Add "${tenantId}" to the tenantProvider()'s \`byTenant\` map, or give it a \`fallback\`.`,
            details: { tenant: tenantId ?? null, available: Object.keys(node.variants.byTenant) },
          },
        )
      }

      return this.#instantiate(target, scope, stack)
    }

    if (stack.includes(id)) {
      throw new LatticeError(
        LatticeErrorCode.CIRCULAR_DEPENDENCY,
        `Circular dependency detected while resolving ${node.name}.`,
        {
          location: id,
          trace: [...stack, id].map((entry) => this.#nodes.get(entry)?.name ?? entry),
          fix: "Break the cycle by extracting the shared behaviour, or depend on an interface token implemented by only one side.",
        },
      )
    }

    const cache = this.#cacheFor(node, scope)

    if (cache === undefined && node.scope !== Scope.Transient) {
      throw new LatticeError(
        LatticeErrorCode.SCOPE_UNAVAILABLE,
        `${node.name} is ${node.scope}-scoped but was resolved outside an active ${node.scope} scope.`,
        {
          location: id,
          fix:
            node.scope === Scope.Request
              ? "Resolve it from `ctx.container` inside a request, or widen it to Singleton."
              : "Open a tenant scope with `container.createTenantScope(tenantId)` before resolving.",
        },
      )
    }

    const cached = cache?.get(id)
    if (cached !== undefined) return cached

    const pending = this.#construct(node, provider, scope, [...stack, id])
    if (cache !== undefined) {
      cache.set(id, pending)
      pending.catch(() => {
        if (cache.get(id) === pending) cache.delete(id)
      })
    }
    return pending
  }

  async #construct(
    node: ProviderNode,
    provider: NormalizedProvider,
    scope: ScopeState,
    stack: readonly string[],
  ): Promise<unknown> {
    const deps: unknown[] = []
    for (const dependencyId of node.dependencies) {
      deps.push(await this.#instantiate(dependencyId, scope, stack))
    }

    const instance = await provider.create(deps)
    if (node.scope !== Scope.Transient && implementsHook(instance, "dispose")) {
      const owner =
        node.scope === Scope.Module
          ? this.#moduleScope(node.module)
          : node.scope === Scope.Singleton
            ? this.#root
            : (this.#findScope(scope, node.scope) ?? scope)
      owner.disposables.push(instance)
    }
    return instance
  }
}

/** Shared empty resolution stack, so the cached-hit path allocates nothing. */
const ROOT_STACK: readonly string[] = Object.freeze([])

export type { ScopeState }
