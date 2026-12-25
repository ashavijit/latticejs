import { createHash } from "node:crypto"
import { Application, type ApplicationOptions } from "../application/application.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { ApplicationGraph, ProviderNode } from "../graph/nodes.js"
import { serializeGraph } from "../graph/serialize.js"
import type { ModuleRef } from "../module/types.js"

export interface AotProviderPlan {
  readonly id: string
  readonly name: string
  readonly module: string
  readonly scope: ProviderNode["scope"]
  readonly kind: ProviderNode["kind"]
  readonly dependencies: readonly string[]
  readonly exported: boolean
}

export interface AotManifest {
  readonly schemaVersion: 1
  readonly checksum: string
  readonly root: string
  readonly order: readonly string[]
  readonly providers: Readonly<Record<string, AotProviderPlan>>
}

export interface BootAotOptions extends ApplicationOptions {
  /** Verify the runtime graph checksum against `manifest.checksum`. Defaults to true. */
  verifyChecksum?: boolean
}

/** Computes the canonical SHA-256 checksum matching `lattice build` artifacts. */
export function computeGraphChecksum(graph: ApplicationGraph): string {
  const canonical = serializeGraph(graph, 0)
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`
}

/**
 * Verifies that a prebuilt {@link AotManifest} matches a live graph's canonical checksum.
 *
 * @throws {LatticeError} With `LATTICE_AOT_STALE_ARTIFACT` when the manifest is stale.
 */
export function verifyAotManifest(graph: ApplicationGraph, manifest: AotManifest): void {
  const actual = computeGraphChecksum(graph)
  if (actual !== manifest.checksum) {
    throw new LatticeError(
      LatticeErrorCode.AOT_STALE_ARTIFACT,
      `AOT manifest checksum mismatch: expected ${manifest.checksum}, got ${actual}.`,
      {
        fix: "Re-run `lattice build` so dist/aot.manifest.json and dist/graph.json match the current source.",
        details: { expected: manifest.checksum, actual, root: manifest.root },
      },
    )
  }
}

/**
 * Boots an application from a precomputed AOT manifest produced by `lattice build`.
 *
 * Verifies the graph checksum (failing loudly with `LATTICE_AOT_STALE_ARTIFACT` on drift),
 * resolves singletons along the precomputed topological `manifest.order`, and runs normal
 * lifecycle startup without redundant discovery or sorting work.
 */
export async function bootAot(
  root: ModuleRef,
  manifest: AotManifest,
  options: BootAotOptions = {},
): Promise<Application> {
  const { verifyChecksum = true, ...appOptions } = options

  if (verifyChecksum) {
    const { graph } = await Application.inspect(root, { silent: true, shutdownHooks: false })
    verifyAotManifest(graph, manifest)
  }

  const app = await Application.create(root, appOptions)
  for (const providerId of manifest.order) {
    const plan = manifest.providers[providerId]
    if (plan === undefined) continue
    if (plan.scope === "singleton" || plan.scope === "module") {
      await app.container.resolveById(providerId)
    }
  }
  return app
}
