import type { ApplicationGraph, ProviderNode } from "@latticejs/core"

function providerTargets(node: ProviderNode): readonly string[] {
  if (node.variants === undefined) return node.dependencies
  const variants = Object.values(node.variants.byTenant)
  return node.variants.fallback === undefined
    ? [...node.dependencies, ...variants]
    : [...node.dependencies, ...variants, node.variants.fallback]
}

/** Providers that depend on `id`, directly or transitively — the blast radius of a change. */
export function dependentsOf(graph: ApplicationGraph, id: string): readonly ProviderNode[] {
  const direct = new Map<string, ProviderNode[]>()
  for (const node of graph.providers) {
    for (const dependency of providerTargets(node)) {
      const list = direct.get(dependency) ?? []
      list.push(node)
      direct.set(dependency, list)
    }
  }

  const seen = new Set<string>([id])
  const queue = [id]
  const result: ProviderNode[] = []

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head] as string
    for (const dependent of direct.get(current) ?? []) {
      if (seen.has(dependent.id)) continue
      seen.add(dependent.id)
      result.push(dependent)
      queue.push(dependent.id)
    }
  }

  return result.sort((a, b) => a.id.localeCompare(b.id))
}

/** What `id` is built from, directly or transitively. */
export function dependenciesOf(graph: ApplicationGraph, id: string): readonly ProviderNode[] {
  const byNodeId = new Map(graph.providers.map((node) => [node.id, node]))
  const start = byNodeId.get(id)
  const seen = new Set<string>([id])
  const queue = start === undefined ? [] : [...providerTargets(start)]
  const result: ProviderNode[] = []

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head] as string
    if (seen.has(current)) continue
    seen.add(current)
    const node = byNodeId.get(current)
    if (node === undefined) continue
    result.push(node)
    queue.push(...providerTargets(node))
  }

  return result.sort((a, b) => a.id.localeCompare(b.id))
}

/** Every node id belonging to one module: its providers, routes, events, workflows, queues. */
export function moduleSurface(graph: ApplicationGraph, moduleId: string): readonly string[] {
  return [
    ...graph.providers.filter((node) => node.module === moduleId),
    ...graph.routes.filter((node) => node.module === moduleId),
    ...graph.events.filter((node) => node.module === moduleId),
    ...graph.workflows.filter((node) => node.module === moduleId),
    ...graph.queues.filter((node) => node.module === moduleId),
  ]
    .map((node) => node.id)
    .sort()
}
