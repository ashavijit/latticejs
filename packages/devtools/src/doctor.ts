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

      const depthOf = (id: string, seen: Set<string>): number => {
        const cached = depths.get(id)
        if (cached !== undefined) return cached
        if (seen.has(id)) return 0
        seen.add(id)
        const children = imports.get(id) ?? []
        const depth =
          children.length === 0 ? 1 : 1 + Math.max(...children.map((child) => depthOf(child, seen)))
        depths.set(id, depth)
        return depth
      }

      return graph.modules
        .filter((node) => depthOf(node.id, new Set()) > thresholds.importChainDepth)
        .map((node) => ({
          rule: "deep-import-chain",
          severity: "info" as const,
          message: `Module "${node.name}" sits atop an import chain ${depths.get(node.id)} deep.`,
          fix: "Deep chains make bootstrap order and blast radius hard to reason about; flatten where imports exist only to re-export.",
          location: node.id,
        }))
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
    (graph) =>
      graph.routes
        .filter((node) => node.method !== "WS")
        .filter((node) => node.module !== "module:http")
        .filter((node) => Object.values(node.contracts).every((value) => value === undefined))
        .map((node) => ({
          rule: "uncontracted-route",
          severity: "warning" as const,
          message: `Route "${node.method} ${node.path}" declares no contracts.`,
          fix: "Attach @Contract / .contract() — uncontracted routes skip validation and vanish from OpenAPI.",
          location: node.id,
        })),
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
      const consumed = new Set(graph.providers.flatMap((node) => node.dependencies))
      const providerById = new Map(graph.providers.map((node) => [node.id, node]))

      return graph.modules
        .filter((node) => !node.internal)
        .flatMap((node) =>
          node.exports
            .filter((id) => providerById.has(id) && !consumed.has(id))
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
