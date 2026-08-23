import type { ApplicationGraph } from "../graph/nodes.js"
import type { GraphIssue } from "../graph/validator.js"
import type { TransportAddress } from "./transport.js"

const CHECK = "✓"
const WARN = "⚠"

/**
 * Renders the startup summary printed by `lattice dev` and by a bare `app.listen()`.
 *
 * The counts come straight from the graph, so what is printed is exactly what the runtime
 * will serve.
 */
export function renderBanner(
  graph: ApplicationGraph,
  addresses: readonly TransportAddress[],
  issues: readonly GraphIssue[] = [],
): string {
  const visible = graph.providers.filter((node) => !node.internal)
  const providers = visible.filter((node) => node.role === "provider")
  const controllers = visible.filter((node) => node.role === "controller")
  const modules = graph.modules.filter((node) => !node.internal)

  const lines = [
    "",
    "LatticeJS",
    "",
    `${CHECK} Application initialized`,
    `${CHECK} ${count(modules.length, "module")}`,
    `${CHECK} ${count(providers.length, "provider")}`,
    `${CHECK} ${count(controllers.length, "controller")}`,
    `${CHECK} ${count(graph.routes.length, "route")}`,
  ]

  if (graph.events.length > 0) {
    lines.push(`${CHECK} ${count(graph.events.length, "event")}`)
  }

  for (const issue of issues.filter((entry) => entry.severity === "warning")) {
    lines.push(`${WARN} ${issue.message}`)
  }

  if (addresses.length > 0) {
    lines.push("")
    for (const address of addresses) {
      lines.push(`HTTP server running on ${address.url}`)
    }
  }

  lines.push("")
  return lines.join("\n")
}

function count(value: number, noun: string): string {
  return `${value} ${noun}${value === 1 ? "" : "s"}`
}
