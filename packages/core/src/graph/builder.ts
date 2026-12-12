import {
  isTenantVariantProvider,
  type NormalizedProvider,
  normalizeProvider,
  normalizeVariant,
  type TenantVariantProvider,
} from "../di/provider.js"
import { Scope } from "../di/scope.js"
import { type InjectionToken, token, tokenName } from "../di/token.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { resolveModule } from "../module/resolve-module.js"
import type { ModuleDefinition, ModuleRef } from "../module/types.js"
import {
  type ApplicationGraph,
  type DependencyEdge,
  GRAPH_VERSION,
  type ModuleNode,
  moduleId,
  type ProviderNode,
  providerId,
  type VariantMap,
} from "./nodes.js"

/** A dependency a provider declared that no visible provider satisfies. */
export interface UnresolvedDependency {
  readonly from: string
  readonly token: string
  readonly position: number
  readonly module: string
  readonly ownedBy: string | undefined
}

/** Everything the runtime needs that is deliberately absent from the serializable graph. */
export interface GraphBindings {
  /** Provider id to the closure that constructs it. */
  readonly instances: ReadonlyMap<string, NormalizedProvider>
  /** Per-module view of which provider id a token resolves to. */
  readonly visibility: ReadonlyMap<string, ReadonlyMap<InjectionToken, string>>
  /** The root module's name, used as the default resolution scope. */
  readonly rootModule: string
}

export interface BuildResult {
  readonly graph: ApplicationGraph
  readonly bindings: GraphBindings
  readonly unresolved: readonly UnresolvedDependency[]
}

export interface BuildOptions {
  /**
   * Modules merged in alongside the root tree and treated as globally visible.
   *
   * The runtime uses this to expose itself — the container, the logger and the graph — to
   * user providers without the user importing an internal module.
   */
  globals?: readonly ModuleRef[]
}

/** Tenant key used for the implementation that serves tenants with no explicit variant. */
export const FALLBACK_VARIANT = "*"

interface ModuleBuild {
  readonly definition: ModuleDefinition
  readonly ownTokens: Map<InjectionToken, string>
  readonly visible: Map<InjectionToken, string>
  readonly exported: Set<string>
  readonly nodeIds: string[]
}

type MutableProviderNode = Omit<ProviderNode, "dependencies"> & {
  visibility: ProviderNode["visibility"]
  dependencies: string[]
}

/**
 * Builds the Application Graph from a root module.
 *
 * The result is structurally complete but not yet validated: cycles, scope widening and
 * boundary violations are reported by {@link validateGraph}, which runs against this output.
 */
export function buildGraph(root: ModuleRef, options: BuildOptions = {}): BuildResult {
  const definitions = collectModules(root, options.globals ?? [])
  const builds = new Map<string, ModuleBuild>()
  const instances = new Map<string, NormalizedProvider>()
  const nodes = new Map<string, MutableProviderNode>()
  const globals: ModuleDefinition[] = []

  for (const definition of definitions) {
    builds.set(definition.name, {
      definition,
      ownTokens: new Map(),
      visible: new Map(),
      exported: new Set(),
      nodeIds: [],
    })
    if (definition.global) globals.push(definition)
  }

  for (const definition of definitions) {
    const build = builds.get(definition.name) as ModuleBuild
    const controllers = new Set<unknown>(definition.controllers)

    for (const raw of [...definition.providers, ...definition.controllers]) {
      if (isTenantVariantProvider(raw)) {
        registerTenantVariants(build, raw, nodes, instances)
        continue
      }

      const normalized = normalizeProvider(raw)
      assertUniqueToken(build, normalized)

      const id = uniqueId(providerId(definition.name, normalized.name), nodes)
      build.ownTokens.set(normalized.token, id)
      build.nodeIds.push(id)
      instances.set(id, normalized)
      nodes.set(id, {
        id,
        name: normalized.name,
        module: moduleId(definition.name),
        kind: normalized.kind,
        scope: normalized.scope,
        visibility: "internal",
        role: controllers.has(raw) ? "controller" : "provider",
        implementation: normalized.implementation,
        dependencies: [],
        internal: definition.internal,
        variants: undefined,
        variantOf: undefined,
      })
    }
  }

  for (const definition of definitions) {
    const build = builds.get(definition.name) as ModuleBuild

    for (const globalModule of globals) {
      if (globalModule.name === definition.name) continue
      copyExports(builds, globalModule, build.visible)
    }

    for (const ref of definition.imports) {
      copyExports(builds, resolveModule(ref, `module:${definition.name}`), build.visible)
    }

    for (const [tokenRef, id] of build.ownTokens) {
      build.visible.set(tokenRef, id)
    }
  }

  for (const definition of definitions) {
    const build = builds.get(definition.name) as ModuleBuild

    for (const tokenRef of definition.exports) {
      const id = build.ownTokens.get(tokenRef) ?? build.visible.get(tokenRef)
      if (id === undefined) {
        throw new LatticeError(
          LatticeErrorCode.MODULE_BOUNDARY_VIOLATION,
          `Module "${definition.name}" exports ${tokenName(tokenRef)}, which it neither provides nor imports.`,
          {
            location: `module:${definition.name}`,
            fix: `Add ${tokenName(tokenRef)} to the module's \`providers\`, or import the module that exports it before re-exporting.`,
          },
        )
      }
      build.exported.add(id)
      const node = nodes.get(id)
      if (node !== undefined) node.visibility = "public"
    }
  }

  const unresolved: UnresolvedDependency[] = []
  const edges: DependencyEdge[] = []
  const seenEdges = new Set<string>()
  const pushEdge = (edge: DependencyEdge): void => {
    if (seenEdges.has(edge.id)) return
    seenEdges.add(edge.id)
    edges.push(edge)
  }

  for (const definition of definitions) {
    const build = builds.get(definition.name) as ModuleBuild

    for (const id of build.nodeIds) {
      const provider = instances.get(id) as NormalizedProvider
      const node = nodes.get(id) as MutableProviderNode

      provider.deps.forEach((dep, position) => {
        const target = build.visible.get(dep)
        if (target === undefined) {
          unresolved.push({
            from: id,
            token: tokenName(dep),
            position,
            module: definition.name,
            ownedBy: findOwner(builds, dep),
          })
          return
        }
        node.dependencies.push(target)
        pushEdge({ id: `${id}->${target}`, from: id, to: target, kind: "provides" })
      })

      for (const variantId of variantIds(node)) {
        pushEdge({ id: `${id}->${variantId}`, from: id, to: variantId, kind: "provides" })
      }
    }

    for (const ref of definition.imports) {
      const imported = resolveModule(ref, `module:${definition.name}`)
      pushEdge({
        id: `${moduleId(definition.name)}->${moduleId(imported.name)}`,
        from: moduleId(definition.name),
        to: moduleId(imported.name),
        kind: "imports",
      })
    }
  }

  const modules: ModuleNode[] = definitions.map((definition) => {
    const build = builds.get(definition.name) as ModuleBuild
    return {
      id: moduleId(definition.name),
      name: definition.name,
      global: definition.global,
      internal: definition.internal,
      imports: definition.imports.map((ref) => moduleId(resolveModule(ref).name)),
      providers: build.nodeIds.filter((id) => nodes.get(id)?.role === "provider"),
      controllers: build.nodeIds.filter((id) => nodes.get(id)?.role === "controller"),
      exports: [...build.exported],
    }
  })

  const rootDefinition = resolveModule(root)

  return {
    graph: {
      version: GRAPH_VERSION,
      root: moduleId(rootDefinition.name),
      modules,
      providers: [...nodes.values()].map((node) => ({
        ...node,
        dependencies: [...node.dependencies],
      })),
      routes: [],
      events: [],
      workflows: [],
      queues: [],
      dependencies: edges,
    },
    bindings: {
      instances,
      visibility: new Map([...builds].map(([name, build]) => [name, build.visible])),
      rootModule: rootDefinition.name,
    },
    unresolved,
  }
}

function registerTenantVariants(
  build: ModuleBuild,
  provider: TenantVariantProvider,
  nodes: Map<string, MutableProviderNode>,
  instances: Map<string, NormalizedProvider>,
): void {
  const moduleName = build.definition.name
  const name = tokenName(provider.provide)
  const scope = provider.scope ?? Scope.Tenant

  if (build.ownTokens.has(provider.provide)) {
    throw new LatticeError(
      LatticeErrorCode.DUPLICATE_PROVIDER,
      `Module "${moduleName}" provides ${name} more than once.`,
      {
        location: `module:${moduleName}`,
        fix: "A tenantProvider() already owns this token — fold the other declaration into its `byTenant` map or its `fallback`.",
      },
    )
  }

  const entries: [string, string][] = []
  let fallbackId: string | undefined

  const register = (tenantId: string, variant: Parameters<typeof normalizeVariant>[0]): string => {
    const variantToken = token(`${name}@${tenantId}`)
    const normalized = normalizeVariant(variant, variantToken, `${name}@${tenantId}`, scope)
    const id = uniqueId(providerId(moduleName, `${name}@${tenantId}`), nodes)

    build.nodeIds.push(id)
    instances.set(id, normalized)
    nodes.set(id, {
      id,
      name: normalized.name,
      module: moduleId(moduleName),
      kind: normalized.kind,
      scope: normalized.scope,
      visibility: "internal",
      role: "provider",
      implementation: normalized.implementation,
      dependencies: [],
      internal: build.definition.internal,
      variants: undefined,
      variantOf: tenantId,
    })
    return id
  }

  for (const [tenantId, variant] of Object.entries(provider.byTenant)) {
    entries.push([tenantId, register(tenantId, variant)])
  }

  if (provider.fallback !== undefined) {
    fallbackId = register(FALLBACK_VARIANT, provider.fallback)
  }

  if (entries.length === 0 && fallbackId === undefined) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_PROVIDER,
      `tenantProvider() for ${name} declares no implementations.`,
      {
        location: `module:${moduleName}`,
        fix: "Add at least one entry to `byTenant`, or a `fallback`.",
      },
    )
  }

  const dispatcherId = uniqueId(providerId(moduleName, name), nodes)
  const variants: VariantMap = {
    byTenant: Object.fromEntries(entries),
    fallback: fallbackId,
  }

  build.ownTokens.set(provider.provide, dispatcherId)
  build.nodeIds.push(dispatcherId)
  instances.set(dispatcherId, {
    token: provider.provide,
    name,
    kind: "alias",
    scope,
    deps: [],
    create: () => {
      throw new LatticeError(
        LatticeErrorCode.INTERNAL,
        `The tenant dispatcher for ${name} was constructed directly.`,
        {
          fix: "This is a framework bug — the container must route variant nodes before construction.",
        },
      )
    },
    aliasOf: undefined,
    implementation: undefined,
    target: undefined,
  })
  nodes.set(dispatcherId, {
    id: dispatcherId,
    name,
    module: moduleId(moduleName),
    kind: "alias",
    scope,
    visibility: "internal",
    role: "provider",
    implementation: undefined,
    dependencies: [],
    internal: build.definition.internal,
    variants,
    variantOf: undefined,
  })
}

function assertUniqueToken(build: ModuleBuild, normalized: NormalizedProvider): void {
  if (!build.ownTokens.has(normalized.token)) return
  throw new LatticeError(
    LatticeErrorCode.DUPLICATE_PROVIDER,
    `Module "${build.definition.name}" provides ${normalized.name} more than once.`,
    {
      location: `module:${build.definition.name}`,
      fix: "Remove the duplicate entry from the module's `providers` array, or give one of them a distinct token.",
    },
  )
}

function variantIds(node: MutableProviderNode): readonly string[] {
  if (node.variants === undefined) return []
  const ids = Object.values(node.variants.byTenant)
  return node.variants.fallback === undefined ? ids : [...ids, node.variants.fallback]
}

/**
 * Walks the module tree from a root, in dependency order.
 *
 * Exposed so bootstrap can gather module-contributed plugins before the graph is built —
 * plugins add route and event nodes, which has to happen while the graph is still mutable.
 */
export function collectModuleDefinitions(
  root: ModuleRef,
  extra: readonly ModuleRef[] = [],
): readonly ModuleDefinition[] {
  return collectModules(root, extra)
}

function collectModules(root: ModuleRef, extra: readonly ModuleRef[] = []): ModuleDefinition[] {
  const seen = new Set<ModuleDefinition>()
  const byName = new Map<string, ModuleDefinition>()
  const ordered: ModuleDefinition[] = []

  const visit = (ref: ModuleRef, importedBy: string | undefined): void => {
    const definition = resolveModule(ref, importedBy)
    if (seen.has(definition)) return
    seen.add(definition)

    const clash = byName.get(definition.name)
    if (clash !== undefined && clash !== definition) {
      throw new LatticeError(
        LatticeErrorCode.DUPLICATE_MODULE,
        `Two different modules are both named "${definition.name}".`,
        {
          location: `module:${definition.name}`,
          fix: "Give one of them an explicit distinct `name` — module names are the namespace for every provider id in the graph.",
        },
      )
    }
    byName.set(definition.name, definition)

    for (const imported of definition.imports) {
      visit(imported, `module:${definition.name}`)
    }
    ordered.push(definition)
  }

  for (const ref of extra) visit(ref, "<runtime>")
  visit(root, undefined)
  return ordered
}

function copyExports(
  builds: Map<string, ModuleBuild>,
  from: ModuleDefinition,
  into: Map<InjectionToken, string>,
): void {
  const source = builds.get(from.name)
  if (source === undefined) return
  for (const tokenRef of from.exports) {
    const id = source.ownTokens.get(tokenRef) ?? source.visible.get(tokenRef)
    if (id !== undefined) into.set(tokenRef, id)
  }
}

function findOwner(builds: Map<string, ModuleBuild>, tokenRef: InjectionToken): string | undefined {
  for (const [name, build] of builds) {
    if (build.ownTokens.has(tokenRef)) return name
  }
  return undefined
}

function uniqueId(base: string, taken: ReadonlyMap<string, unknown>): string {
  if (!taken.has(base)) return base
  let suffix = 2
  while (taken.has(`${base}#${suffix}`)) suffix += 1
  return `${base}#${suffix}`
}
