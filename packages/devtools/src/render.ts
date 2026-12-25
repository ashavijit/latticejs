import type { ApplicationGraph, DependencyEdge, ProviderNode } from "@latticejs/core"

export interface RenderGraphOptions {
  /** Include framework-internal modules and providers (`HttpModule`, `EventsModule`, etc.). */
  includeInternal?: boolean
  /** Optional graph title shown as a comment or DOT label. */
  title?: string
}

/**
 * Filters internal modules/providers out of a graph while keeping user routes, events,
 * workflows, and queues so diagrams stay focused on application architecture.
 */
export function filterGraphForDisplay(
  graph: ApplicationGraph,
  includeInternal = false,
): ApplicationGraph {
  if (includeInternal) return graph

  const modules = graph.modules.filter((node) => !node.internal)
  const keptModules = new Set(modules.map((node) => node.id))
  const providers = graph.providers.filter((node) => keptModules.has(node.module))
  const keptProviders = new Set(providers.map((node) => node.id))
  const routes = graph.routes.filter(
    (route) => !isInternalFrameworkRoute(route.path, route.module, keptModules),
  )
  const keptRoutes = new Set(routes.map((route) => route.id))
  const keptEvents = new Set(graph.events.map((event) => event.id))
  const keptWorkflows = new Set((graph.workflows ?? []).map((workflow) => workflow.id))
  const keptQueues = new Set((graph.queues ?? []).map((queue) => queue.id))

  const isKept = (id: string): boolean =>
    keptModules.has(id) ||
    keptProviders.has(id) ||
    keptRoutes.has(id) ||
    keptEvents.has(id) ||
    keptWorkflows.has(id) ||
    keptQueues.has(id)

  return {
    ...graph,
    modules,
    providers,
    routes,
    dependencies: graph.dependencies.filter((edge) => isKept(edge.from) && isKept(edge.to)),
  }
}

function isInternalFrameworkRoute(
  path: string,
  moduleId: string,
  keptModules: ReadonlySet<string>,
): boolean {
  if (keptModules.has(moduleId)) return false
  return path === "/health" || path.startsWith("/health/") || path === "/openapi.json"
}

/**
 * Renders the full Application Graph as a Mermaid flowchart (`flowchart TD`), including
 * modules, providers, controllers, tenant variants, routes (HTTP + WS), events, workflows,
 * queues, and all dependency edge kinds.
 */
export function renderGraphMermaid(
  graph: ApplicationGraph,
  options: RenderGraphOptions = {},
): string {
  const filtered = filterGraphForDisplay(graph, options.includeInternal ?? false)
  const id = createIdMapper()
  const lines: string[] = []

  if (options.title !== undefined) {
    lines.push(`%% ${options.title}`)
  }
  lines.push("graph TD")

  const providersByModule = groupByModule(filtered.providers)

  for (const mod of filtered.modules) {
    const modVar = id(mod.id)
    const modSuffix = mod.global ? " (global)" : ""
    lines.push(`  subgraph ${modVar}["${escapeLabel(`${mod.name}${modSuffix}`)}"]`)
    const providers = providersByModule.get(mod.id) ?? []
    for (const provider of providers) {
      const tag = formatProviderLabel(provider)
      lines.push(`    ${id(provider.id)}["${escapeLabel(tag)}"]`)
    }
    lines.push("  end")
  }

  // Functional routes (owned by module:http when filtered) live outside module subgraphs.
  const shownModules = new Set(filtered.modules.map((mod) => mod.id))
  for (const route of filtered.routes) {
    const label = `${route.method} ${route.path}`
    const shape =
      route.method === "WS" ? `(["${escapeLabel(label)}"])` : `["${escapeLabel(label)}"]`
    lines.push(`  ${id(route.id)}${shape}`)
    if (!shownModules.has(route.module) && route.controller === undefined) {
      // Unattached functional route stays top-level.
    }
  }

  for (const event of filtered.events) {
    lines.push(`  ${id(event.id)}{{"${escapeLabel(`event: ${event.name}`)}"}}`)
  }

  for (const workflow of filtered.workflows ?? []) {
    const stepCount = workflow.steps.length
    const label = `workflow: ${workflow.name} (${stepCount} step${stepCount === 1 ? "" : "s"})`
    lines.push(`  ${id(workflow.id)}[["${escapeLabel(label)}"]]`)
  }

  for (const queue of filtered.queues ?? []) {
    const label = `queue: ${queue.name} (${queue.workers}w)`
    lines.push(`  ${id(queue.id)}[("${escapeLabel(label)}")]`)
  }

  const emittedEdges = new Set<string>()
  const pushEdge = (line: string): void => {
    if (emittedEdges.has(line)) return
    emittedEdges.add(line)
    lines.push(line)
  }

  for (const edge of filtered.dependencies) {
    pushEdge(`  ${formatMermaidEdge(id, edge)}`)
  }

  for (const provider of filtered.providers) {
    if (provider.variants === undefined) continue
    for (const [tenant, targetId] of Object.entries(provider.variants.byTenant)) {
      pushEdge(`  ${id(provider.id)} -.->|tenant:${escapeLabel(tenant)}| ${id(targetId)}`)
    }
    if (provider.variants.fallback !== undefined) {
      pushEdge(`  ${id(provider.id)} -.->|fallback| ${id(provider.variants.fallback)}`)
    }
  }

  return lines.join("\n")
}

/**
 * Renders the full Application Graph in Graphviz DOT format with module clusters,
 * typed shapes for providers/routes/events/workflows/queues, and styled edge kinds.
 */
export function renderGraphDot(graph: ApplicationGraph, options: RenderGraphOptions = {}): string {
  const filtered = filterGraphForDisplay(graph, options.includeInternal ?? false)
  const id = createIdMapper()
  const lines = ["digraph application {", '  rankdir="LR";', '  node [fontname="Helvetica"];']

  if (options.title !== undefined) {
    lines.push(`  label="${escapeLabel(options.title)}";`, '  labelloc="t";')
  }

  const providersByModule = groupByModule(filtered.providers)
  for (const mod of filtered.modules) {
    const clusterId = `cluster_${id(mod.id)}`
    lines.push(`  subgraph ${clusterId} {`)
    lines.push(`    label="${escapeLabel(mod.name)}";`)
    const providers = providersByModule.get(mod.id) ?? []
    for (const provider of providers) {
      const shape = provider.role === "controller" ? "component" : "box"
      lines.push(
        `    ${id(provider.id)} [shape=${shape}, label="${escapeLabel(provider.name)}", tooltip="${escapeLabel(formatProviderLabel(provider))}"];`,
      )
    }
    lines.push("  }")
  }

  for (const route of filtered.routes) {
    const shape = route.method === "WS" ? "oval" : "note"
    lines.push(
      `  ${id(route.id)} [shape=${shape}, label="${escapeLabel(`${route.method} ${route.path}`)}"];`,
    )
  }

  for (const event of filtered.events) {
    lines.push(`  ${id(event.id)} [shape=diamond, label="${escapeLabel(event.name)}"];`)
  }

  for (const workflow of filtered.workflows ?? []) {
    lines.push(
      `  ${id(workflow.id)} [shape=hexagon, label="${escapeLabel(`${workflow.name} (${workflow.steps.length})`)}"];`,
    )
  }

  for (const queue of filtered.queues ?? []) {
    lines.push(
      `  ${id(queue.id)} [shape=cylinder, label="${escapeLabel(`${queue.name} (${queue.workers}w)`)}"];`,
    )
  }

  for (const edge of filtered.dependencies) {
    lines.push(`  ${formatDotEdge(id, edge)}`)
  }

  for (const provider of filtered.providers) {
    if (provider.variants === undefined) continue
    for (const [tenant, targetId] of Object.entries(provider.variants.byTenant)) {
      lines.push(
        `  ${id(provider.id)} -> ${id(targetId)} [style=dashed, label="tenant:${escapeLabel(tenant)}"];`,
      )
    }
    if (provider.variants.fallback !== undefined) {
      lines.push(
        `  ${id(provider.id)} -> ${id(provider.variants.fallback)} [style=dashed, label="fallback"];`,
      )
    }
  }

  lines.push("}")
  return lines.join("\n")
}

function groupByModule(providers: readonly ProviderNode[]): Map<string, ProviderNode[]> {
  const map = new Map<string, ProviderNode[]>()
  for (const provider of providers) {
    const bucket = map.get(provider.module) ?? []
    bucket.push(provider)
    map.set(provider.module, bucket)
  }
  for (const bucket of map.values()) {
    bucket.sort((a, b) => a.name.localeCompare(b.name))
  }
  return map
}

function formatProviderLabel(provider: ProviderNode): string {
  const parts = [provider.name, `(${provider.scope})`]
  if (provider.variantOf !== undefined) parts.push(`@${provider.variantOf}`)
  return parts.join(" ")
}

function formatMermaidEdge(id: (raw: string) => string, edge: DependencyEdge): string {
  const from = id(edge.from)
  const to = id(edge.to)
  switch (edge.kind) {
    case "imports":
      return `${from} -->|imports| ${to}`
    case "provides":
      return `${from} -.-> ${to}`
    case "handles":
      return `${from} ==> ${to}`
    case "emits":
      return `${from} -->|emits| ${to}`
    case "consumes":
      return `${from} -->|consumes| ${to}`
    case "triggers":
      return `${from} -->|triggers| ${to}`
  }
}

function formatDotEdge(id: (raw: string) => string, edge: DependencyEdge): string {
  const from = id(edge.from)
  const to = id(edge.to)
  switch (edge.kind) {
    case "imports":
      return `${from} -> ${to} [label="imports"];`
    case "provides":
      return `${from} -> ${to} [style=dotted];`
    case "handles":
      return `${from} -> ${to} [style=bold, label="handles"];`
    case "emits":
      return `${from} -> ${to} [label="emits"];`
    case "consumes":
      return `${from} -> ${to} [label="consumes"];`
    case "triggers":
      return `${from} -> ${to} [label="triggers"];`
  }
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

function createIdMapper(): (raw: string) => string {
  const assigned = new Map<string, string>()
  const used = new Set<string>()
  return (raw: string): string => {
    const existing = assigned.get(raw)
    if (existing !== undefined) return existing
    const base = raw.replace(/[^A-Za-z0-9_]/g, "_")
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base}_${suffix}`
      suffix += 1
    }
    assigned.set(raw, candidate)
    used.add(candidate)
    return candidate
  }
}
