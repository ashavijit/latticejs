import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { ApplicationGraph } from "./nodes.js"

/**
 * Serializes a graph to deterministic JSON.
 *
 * Node order is normalized by id, so two runs of the same application — and the decorator
 * and decorator-free forms of the same application — produce byte-identical output. That
 * property is what `lattice build` artifacts and the dual-API parity tests rely on.
 */
export function serializeGraph(graph: ApplicationGraph, indent = 2): string {
  return JSON.stringify(normalizeGraph(graph), null, indent)
}

/** Returns a copy of the graph with every collection sorted by id. */
export function normalizeGraph(graph: ApplicationGraph): ApplicationGraph {
  return {
    version: graph.version,
    root: graph.root,
    modules: [...graph.modules].sort(byId).map((node) => ({
      ...node,
      imports: [...node.imports].sort(),
      providers: [...node.providers].sort(),
      controllers: [...node.controllers].sort(),
      exports: [...node.exports].sort(),
    })),
    providers: [...graph.providers].sort(byId).map((node) =>
      node.variants === undefined
        ? node
        : {
            ...node,
            variants: {
              byTenant: Object.fromEntries(
                Object.entries(node.variants.byTenant).sort(([a], [b]) =>
                  a < b ? -1 : a > b ? 1 : 0,
                ),
              ),
              fallback: node.variants.fallback,
            },
          },
    ),
    routes: [...graph.routes].sort(byId),
    events: [...graph.events].sort(byId).map((node) => ({
      ...node,
      producers: [...node.producers].sort(),
      consumers: [...node.consumers].sort(),
    })),
    workflows: [...(graph.workflows ?? [])].sort(byId),
    queues: [...(graph.queues ?? [])].sort(byId),
    dependencies: [...graph.dependencies].sort(byId),
  }
}

/** Parses a graph previously written by {@link serializeGraph}. */
export function parseGraph(json: string): ApplicationGraph {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_ARGUMENT,
      `Failed to parse ApplicationGraph JSON: ${error instanceof Error ? error.message : String(error)}`,
      {
        fix: "Ensure the file contains valid JSON produced by serializeGraph() or `lattice build`.",
      },
    )
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).version !== "number" ||
    typeof (parsed as Record<string, unknown>).root !== "string" ||
    !Array.isArray((parsed as Record<string, unknown>).modules) ||
    !Array.isArray((parsed as Record<string, unknown>).providers) ||
    !Array.isArray((parsed as Record<string, unknown>).routes) ||
    !Array.isArray((parsed as Record<string, unknown>).events) ||
    !Array.isArray((parsed as Record<string, unknown>).dependencies)
  ) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_ARGUMENT,
      "Invalid ApplicationGraph JSON: missing required fields (version, root, modules, providers, routes, events, dependencies).",
      { fix: "Regenerate the graph artifact with `lattice build` or serializeGraph()." },
    )
  }

  return parsed as ApplicationGraph
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
