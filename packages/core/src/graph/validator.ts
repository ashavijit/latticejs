import { isScopeCompatible, Scope } from "../di/scope.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { UnresolvedDependency } from "./builder.js"
import type { ApplicationGraph, ProviderNode } from "./nodes.js"

export type IssueSeverity = "error" | "warning"

/** A single finding produced by graph validation. */
export interface GraphIssue {
  readonly rule: string
  readonly severity: IssueSeverity
  readonly code: LatticeErrorCode
  readonly message: string
  readonly fix: string
  readonly location: string | undefined
  readonly trace: readonly string[] | undefined
}

/**
 * Validates a built graph.
 *
 * Returns every finding rather than throwing on the first, so `lattice doctor` can report a
 * complete picture. Use {@link assertGraphValid} to fail bootstrap on the first error.
 */
export function validateGraph(
  graph: ApplicationGraph,
  unresolved: readonly UnresolvedDependency[] = [],
): GraphIssue[] {
  const byId = new Map(graph.providers.map((node) => [node.id, node]))
  return [
    ...unresolvedIssues(unresolved, byId),
    ...cycleIssues(graph, byId),
    ...scopeIssues(graph, byId),
    ...unusedIssues(graph),
    ...overExposedIssues(graph),
  ]
}

/**
 * Throws on the first validation error, leaving warnings for the caller to report.
 *
 * @throws {LatticeError} With the offending location, the dependency path and a fix.
 */
export function assertGraphValid(
  graph: ApplicationGraph,
  unresolved: readonly UnresolvedDependency[] = [],
): GraphIssue[] {
  const issues = validateGraph(graph, unresolved)
  const failure = issues.find((issue) => issue.severity === "error")

  if (failure !== undefined) {
    throw new LatticeError(failure.code, failure.message, {
      fix: failure.fix,
      ...(failure.location === undefined ? {} : { location: failure.location }),
      ...(failure.trace === undefined ? {} : { trace: failure.trace }),
    })
  }

  return issues
}

function unresolvedIssues(
  unresolved: readonly UnresolvedDependency[],
  byId: ReadonlyMap<string, ProviderNode>,
): GraphIssue[] {
  return unresolved.map((entry) => {
    const consumer = byId.get(entry.from)?.name ?? entry.from
    const owner = entry.ownedBy
    const fix =
      owner === undefined
        ? `Add ${entry.token} to the \`providers\` array of module "${entry.module}".`
        : `Module "${owner}" provides ${entry.token} but does not export it. Add it to that module's \`exports\`, and import "${owner}" from "${entry.module}".`

    return {
      rule: "unresolved-dependency",
      severity: "error",
      code:
        owner === undefined
          ? LatticeErrorCode.UNRESOLVED_DEPENDENCY
          : LatticeErrorCode.MODULE_BOUNDARY_VIOLATION,
      message: `${consumer} depends on ${entry.token} at position ${entry.position}, which is not visible from module "${entry.module}".`,
      fix,
      location: entry.from,
      trace: [consumer, entry.token],
    }
  })
}

function variantIds(node: ProviderNode): readonly string[] {
  if (node.variants === undefined) return []
  const ids = Object.values(node.variants.byTenant)
  return node.variants.fallback === undefined ? ids : [...ids, node.variants.fallback]
}

function nodeTargets(node: ProviderNode | undefined): readonly string[] {
  if (node === undefined) return []
  const variants = variantIds(node)
  return variants.length === 0 ? node.dependencies : [...node.dependencies, ...variants]
}

function cycleIssues(
  graph: ApplicationGraph,
  byId: ReadonlyMap<string, ProviderNode>,
): GraphIssue[] {
  const issues: GraphIssue[] = []
  const state = new Map<string, "visiting" | "done">()
  const stack: string[] = []
  const reported = new Set<string>()

  const walk = (id: string): void => {
    const current = state.get(id)
    if (current === "done") return

    if (current === "visiting") {
      const start = stack.indexOf(id)
      const cycleIds = stack.slice(start)
      const key = [...cycleIds].sort().join("|")
      const cycle = [...cycleIds, id].map((node) => byId.get(node)?.name ?? node)
      if (!reported.has(key)) {
        reported.add(key)
        issues.push({
          rule: "circular-dependency",
          severity: "error",
          code: LatticeErrorCode.CIRCULAR_DEPENDENCY,
          message: `Circular dependency: ${cycle.join(" -> ")}`,
          fix: "Break the cycle by extracting the shared behaviour into a third provider, or by depending on an interface token that only one side implements.",
          location: id,
          trace: cycle,
        })
      }
      return
    }

    state.set(id, "visiting")
    stack.push(id)
    for (const dependency of nodeTargets(byId.get(id))) {
      walk(dependency)
    }
    stack.pop()
    state.set(id, "done")
  }

  for (const node of graph.providers) walk(node.id)
  return issues
}

function scopeIssues(
  graph: ApplicationGraph,
  byId: ReadonlyMap<string, ProviderNode>,
): GraphIssue[] {
  const issues: GraphIssue[] = []

  for (const node of graph.providers) {
    if (node.scope === Scope.Transient) continue
    const reportedTargets = new Set<string>()
    const visited = new Set<string>([node.id])

    const check = (targets: readonly string[], path: readonly string[]): void => {
      for (const dependencyId of targets) {
        const dependency = byId.get(dependencyId)
        if (dependency === undefined) continue

        if (!isScopeCompatible(node.scope, dependency.scope)) {
          if (!reportedTargets.has(dependency.id)) {
            reportedTargets.add(dependency.id)
            issues.push({
              rule: "scope-widening",
              severity: "error",
              code: LatticeErrorCode.SCOPE_WIDENING,
              message: `${node.name} is ${node.scope}-scoped but depends on ${dependency.name}, which is ${dependency.scope}-scoped.`,
              fix: `Narrow ${node.name} to ${dependency.scope} scope, or inject a factory instead of the instance so the narrower value is resolved per call.`,
              location: node.id,
              trace: [...path, `${dependency.name} (${dependency.scope})`],
            })
          }
          continue
        }

        if (dependency.scope === Scope.Transient && !visited.has(dependency.id)) {
          visited.add(dependency.id)
          check(nodeTargets(dependency), [...path, `${dependency.name} (${dependency.scope})`])
        }
      }
    }

    check(nodeTargets(node), [`${node.name} (${node.scope})`])
  }

  return issues
}

function unusedIssues(graph: ApplicationGraph): GraphIssue[] {
  const consumed = new Set(graph.providers.flatMap((node) => nodeTargets(node)))
  const exported = new Set(graph.modules.flatMap((node) => node.exports))
  const handlers = new Set(graph.routes.map((route) => route.controller ?? ""))

  return graph.providers
    .filter(
      (node) =>
        node.role === "provider" &&
        !consumed.has(node.id) &&
        !exported.has(node.id) &&
        !handlers.has(node.id),
    )
    .map((node) => ({
      rule: "unused-provider",
      severity: "warning" as const,
      code: LatticeErrorCode.INVALID_PROVIDER,
      message: `${node.name} is never injected, exported, or used by a route.`,
      fix: `Remove ${node.name} from module "${node.module}", or export it if it is part of that module's public surface.`,
      location: node.id,
      trace: undefined,
    }))
}

function overExposedIssues(graph: ApplicationGraph): GraphIssue[] {
  return graph.modules
    .filter((node) => {
      if (node.providers.length <= 3) return false
      const own = new Set(node.providers)
      const ownExported = node.exports.filter((id) => own.has(id)).length
      return ownExported === node.providers.length
    })
    .map((node) => ({
      rule: "over-exposed-module",
      severity: "warning" as const,
      code: LatticeErrorCode.MODULE_BOUNDARY_VIOLATION,
      message: `Module "${node.name}" exports all ${node.providers.length} of its providers.`,
      fix: "Export only the providers other modules actually consume — repositories and mappers usually belong to the module's internals.",
      location: node.id,
      trace: undefined,
    }))
}

/** Convenience predicate for callers that only care whether bootstrap can proceed. */
export function hasErrors(issues: readonly GraphIssue[]): boolean {
  return issues.some((issue) => issue.severity === "error")
}
