import type { ApplicationGraph } from "@latticejs/core"

export type DoctorSeverity = "info" | "warning"

/** One architecture finding. Advisory — bootstrap-blocking problems live in core's validator. */
export interface DoctorFinding {
  readonly rule: string
  readonly severity: DoctorSeverity
  readonly message: string
  readonly fix: string
  readonly location: string
}

export interface DoctorThresholds {
  /** Providers per module before `god-module` fires. Default 15. */
  godModuleProviders?: number
  /** Import-chain depth before `deep-import-chain` fires. Default 6. */
  importChainDepth?: number
}

export interface DoctorOptions {
  /** Rules to run; defaults to all. Names as reported in findings. */
  rules?: readonly string[]
  thresholds?: DoctorThresholds
}

type Rule = (graph: ApplicationGraph, thresholds: Required<DoctorThresholds>) => DoctorFinding[]

/**
 * Architecture review over a (possibly serialized) Application Graph.
 *
 * Core's validator blocks bootstrap on wiring *errors*; these rules flag *quality* drift —
 * modules growing without bounds, events nobody consumes, public routes without contracts.
 * Everything works on the plain graph JSON, so `runDoctor` runs equally on a live
 * `Application.inspect()` result or a graph checked into CI from another build.
 */
export function runDoctor(graph: ApplicationGraph, options: DoctorOptions = {}): DoctorFinding[] {
  const thresholds: Required<DoctorThresholds> = {
    godModuleProviders: options.thresholds?.godModuleProviders ?? 15,
    importChainDepth: options.thresholds?.importChainDepth ?? 6,
  }

  if (options.rules !== undefined) {
    const unknown = options.rules.filter((name) => !RULES.has(name))
    if (unknown.length > 0) {
      throw new Error(
        `Unknown doctor rule${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. Available rules: ${[...RULES.keys()].join(", ")}.`,
      )
    }
  }

  const selected =
    options.rules === undefined
      ? [...RULES.entries()]
      : [...RULES.entries()].filter(([name]) => options.rules?.includes(name))

  return selected.flatMap(([, rule]) => rule(graph, thresholds))
}

/** The rule names {@link runDoctor} understands. */
export function doctorRules(): readonly string[] {
  return [...RULES.keys()]
}

const RULES = new Map<string, Rule>([
  [
    "god-module",
    (graph, thresholds) =>
      graph.modules
        .filter((node) => !node.internal)
        .filter(
          (node) => node.providers.length + node.controllers.length > thresholds.godModuleProviders,
        )
        .map((node) => ({
          rule: "god-module",
          severity: "warning" as const,
          message: `Module "${node.name}" holds ${node.providers.length + node.controllers.length} providers — past the ${thresholds.godModuleProviders} threshold.`,
          fix: "Split it along feature seams; large modules blur ownership and slow every change.",
          location: node.id,
        })),
  ],
  [
    "deep-import-chain",
    (graph, thresholds) => {
      const imports = new Map(graph.modules.map((node) => [node.id, node.imports]))
      const depths = new Map<string, number>()

      const depthOf = (id: string, seen: Set<string>): { depth: number; cyclic: boolean } => {
        const cached = depths.get(id)
        if (cached !== undefined) return { depth: cached, cyclic: false }
        if (seen.has(id)) return { depth: 0, cyclic: true }

        seen.add(id)
        const children = imports.get(id) ?? []
        let maxChild = 0
        let cyclic = false
        for (const child of children) {
          const res = depthOf(child, seen)
          if (res.depth > maxChild) maxChild = res.depth
          if (res.cyclic) cyclic = true
        }
        seen.delete(id)

        const depth = children.length === 0 ? 1 : 1 + maxChild
        if (!cyclic) depths.set(id, depth)
        return { depth, cyclic }
      }

      const findings: DoctorFinding[] = []
      for (const node of graph.modules) {
        const { depth } = depthOf(node.id, new Set())
        if (depth > thresholds.importChainDepth) {
          findings.push({
            rule: "deep-import-chain",
            severity: "info" as const,
            message: `Module "${node.name}" sits atop an import chain ${depth} deep.`,
            fix: "Deep chains make bootstrap order and blast radius hard to reason about; flatten where imports exist only to re-export.",
            location: node.id,
          })
        }
      }
      return findings
    },
  ],
  [
    "orphan-event",
    (graph) =>
      graph.events
        .filter((node) => node.consumers.length === 0)
        .map((node) => ({
          rule: "orphan-event",
          severity: "info" as const,
          message: `Event "${node.name}" has no consumers in this application.`,
          fix: "Fine when another service consumes it via a bridge or outbox; otherwise it is dead weight.",
          location: node.id,
        })),
  ],
  [
    "workerless-queue",
    (graph) =>
      graph.queues
        .filter((node) => node.workers === 0)
        .map((node) => ({
          rule: "workerless-queue",
          severity: "info" as const,
          message: `Queue "${node.name}" has no workers in this process.`,
          fix: "Expected for enqueue-only deployments; if this process should drain it, add a worker to QueuesModule.",
          location: node.id,
        })),
  ],
  [
    "uncontracted-route",
    (graph) => {
      const internalModules = new Set(
        graph.modules.filter((node) => node.internal).map((node) => node.id),
      )
      return graph.routes
        .filter((node) => node.method !== "WS")
        .filter((node) => !internalModules.has(node.module))
        .filter((node) => Object.values(node.contracts).every((value) => value === undefined))
        .map((node) => ({
          rule: "uncontracted-route",
          severity: "warning" as const,
          message: `Route "${node.method} ${node.path}" declares no contracts.`,
          fix: "Attach @Contract / .contract() — uncontracted routes skip validation and vanish from OpenAPI.",
          location: node.id,
        }))
    },
  ],
  [
    "variant-without-fallback",
    (graph) =>
      graph.providers
        .filter((node) => node.variants !== undefined && node.variants.fallback === undefined)
        .map((node) => ({
          rule: "variant-without-fallback",
          severity: "warning" as const,
          message: `Provider "${node.name}" has per-tenant variants but no fallback.`,
          fix: "A tenant outside the variant map will fail to resolve; add a default implementation.",
          location: node.id,
        })),
  ],
  [
    "unused-export",
    (graph) => {
      const consumerModules = new Map<string, Set<string>>()
      for (const provider of graph.providers) {
        const targets =
          provider.variants === undefined
            ? provider.dependencies
            : [
                ...provider.dependencies,
                ...Object.values(provider.variants.byTenant),
                ...(provider.variants.fallback === undefined ? [] : [provider.variants.fallback]),
              ]
        for (const depId of targets) {
          const modules = consumerModules.get(depId) ?? new Set<string>()
          modules.add(provider.module)
          consumerModules.set(depId, modules)
        }
      }
      const providerById = new Map(graph.providers.map((node) => [node.id, node]))

      return graph.modules
        .filter((node) => !node.internal)
        .flatMap((node) =>
          node.exports
            .filter((id) => {
              if (!providerById.has(id)) return false
              const consumers = consumerModules.get(id)
              if (consumers === undefined) return true
              for (const consumerModule of consumers) {
                if (consumerModule !== node.id) return false
              }
              return true
            })
            .map((id) => ({
              rule: "unused-export",
              severity: "info" as const,
              message: `Module "${node.name}" exports "${providerById.get(id)?.name}" but nothing imports it.`,
              fix: "Exports are the module's public API; drop what nobody consumes.",
              location: id,
            })),
        )
    },
  ],
])
