import { type ApplicationGraph, parseGraph, serializeGraph } from "@latticejs/core"

export interface NodeChange {
  readonly id: string
  readonly before: unknown
  readonly after: unknown
}

export interface GraphDiff {
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly changed: readonly NodeChange[]
  /** True when nothing differs — the shape of the application is unchanged. */
  readonly clean: boolean
}

const COLLECTIONS = [
  "modules",
  "providers",
  "routes",
  "events",
  "workflows",
  "queues",
  "dependencies",
] as const

/**
 * Structural diff between two Application Graphs.
 *
 * Both sides are plain JSON, so this compares a PR's graph against main's and answers the
 * review question the file diff cannot: *what did this change do to the shape of the
 * application?* New routes, dropped providers, a widened module export, a route whose
 * contract changed — each shows up by stable node id.
 *
 * @example
 * ```ts
 * const diff = diffGraphs(parseGraph(baseline), (await Application.inspect(App)).graph)
 * if (!diff.clean) console.log(diff.added, diff.removed)
 * ```
 */
export function diffGraphs(before: ApplicationGraph, after: ApplicationGraph): GraphDiff {
  const left = parseGraph(serializeGraph(before))
  const right = parseGraph(serializeGraph(after))
  const added: string[] = []
  const removed: string[] = []
  const changed: NodeChange[] = []

  for (const collection of COLLECTIONS) {
    const beforeById = byId(left[collection] ?? [])
    const afterById = byId(right[collection] ?? [])

    for (const [id, node] of afterById) {
      const previous = beforeById.get(id)
      if (previous === undefined) {
        added.push(id)
      } else if (JSON.stringify(previous) !== JSON.stringify(node)) {
        changed.push({ id, before: previous, after: node })
      }
    }
    for (const id of beforeById.keys()) {
      if (!afterById.has(id)) removed.push(id)
    }
  }

  return {
    added: added.sort(),
    removed: removed.sort(),
    changed: changed.sort((a, b) => a.id.localeCompare(b.id)),
    clean: added.length === 0 && removed.length === 0 && changed.length === 0,
  }
}

function byId(nodes: readonly { id: string }[]): Map<string, { id: string }> {
  return new Map(nodes.map((node) => [node.id, node]))
}
