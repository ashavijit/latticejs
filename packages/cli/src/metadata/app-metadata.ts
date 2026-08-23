import type { ApplicationGraph, GraphIssue } from "@latticejs/core"

/** The file name written into the project root. */
export const METADATA_FILE = "app.config.metadata.json"

/** Bumped when the shape changes in a way a consumer must notice. */
export const METADATA_VERSION = 1

export interface MetadataCounts {
  readonly modules: number
  readonly providers: number
  readonly controllers: number
  readonly routes: number
  readonly events: number
  readonly workflows: number
  readonly queues: number
  readonly edges: number
  readonly tenantVariants: number
}

export interface MetadataModule {
  readonly name: string
  readonly id: string
  readonly internal: boolean
  readonly global: boolean
  readonly imports: readonly string[]
  readonly providers: number
  readonly controllers: number
  readonly exports: number
}

export interface MetadataProvider {
  readonly id: string
  readonly name: string
  readonly module: string
  readonly scope: string
  readonly kind: string
  readonly visibility: string
  readonly role: string
  readonly dependencies: readonly string[]
  readonly servesTenant?: string
  readonly tenants?: readonly string[]
}

export interface MetadataRoute {
  readonly id: string
  readonly method: string
  readonly path: string
  readonly module: string
  readonly handler: string
  readonly controller: string | null
  readonly contracts: Readonly<Record<string, string>>
}

export interface MetadataDiagnostic {
  readonly rule: string
  readonly severity: string
  readonly message: string
  readonly fix: string
  readonly location: string | null
}

/**
 * Everything the CLI knows about an application, in one file.
 *
 * Written by `lattice build` and refreshed by `lattice dev`. It is a *derived* artifact: an
 * editor, a CI check or a dashboard can read it without importing the application, and
 * nothing reads it back into the runtime.
 */
export interface AppMetadata {
  readonly $schema: string
  readonly "//": readonly string[]
  readonly metadataVersion: number
  readonly graphVersion: number
  readonly generator: { readonly name: string; readonly version: string }
  readonly generatedAt: string
  readonly project: {
    readonly name: string
    readonly version: string
    readonly root: string
    readonly entry: string | null
  }
  readonly runtime: { readonly node: string; readonly platform: string }
  readonly application: { readonly rootModule: string }
  readonly counts: MetadataCounts
  readonly modules: readonly MetadataModule[]
  readonly providers: readonly MetadataProvider[]
  readonly routes: readonly MetadataRoute[]
  readonly events: readonly {
    readonly id: string
    readonly name: string
    readonly module: string
  }[]
  readonly workflows: readonly {
    readonly id: string
    readonly name: string
    readonly steps: readonly string[]
    readonly trigger: string | null
  }[]
  readonly queues: readonly {
    readonly id: string
    readonly name: string
    readonly workers: number
  }[]
  readonly diagnostics: readonly MetadataDiagnostic[]
}

export interface BuildMetadataInput {
  readonly graph: ApplicationGraph
  readonly issues: readonly GraphIssue[]
  readonly project: { name: string; version: string; root: string; entry: string | null }
  readonly generator: { name: string; version: string }
  /** Injected so the file is reproducible in tests. */
  readonly now?: Date
}

/** Derives the metadata document from a built graph. */
export function buildMetadata(input: BuildMetadataInput): AppMetadata {
  const { graph } = input
  const visible = graph.providers.filter((node) => !node.internal)

  return {
    $schema: "https://latticejs.dev/schema/app-metadata-1.json",
    "//": [
      "AUTO GENERATED — DO NOT EDIT.",
      "Written by `lattice build`. Any change here is overwritten on the next build.",
      "Derived from the Application Graph; edit your modules instead.",
    ],
    metadataVersion: METADATA_VERSION,
    graphVersion: graph.version,
    generator: input.generator,
    generatedAt: (input.now ?? new Date()).toISOString(),
    project: {
      name: input.project.name,
      version: input.project.version,
      root: input.project.root,
      entry: input.project.entry,
    },
    runtime: { node: process.version, platform: process.platform },
    application: { rootModule: graph.root },
    counts: {
      modules: graph.modules.filter((node) => !node.internal).length,
      providers: visible.filter((node) => node.role === "provider").length,
      controllers: visible.filter((node) => node.role === "controller").length,
      routes: graph.routes.length,
      events: graph.events.length,
      workflows: graph.workflows.length,
      queues: graph.queues.length,
      edges: graph.dependencies.length,
      tenantVariants: graph.providers.filter((node) => node.variantOf !== undefined).length,
    },
    modules: [...graph.modules]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({
        name: node.name,
        id: node.id,
        internal: node.internal,
        global: node.global,
        imports: [...node.imports].sort(),
        providers: node.providers.length,
        controllers: node.controllers.length,
        exports: node.exports.length,
      })),
    providers: [...graph.providers]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({
        id: node.id,
        name: node.name,
        module: node.module,
        scope: node.scope,
        kind: node.kind,
        visibility: node.visibility,
        role: node.role,
        dependencies: [...node.dependencies].sort(),
        ...(node.variantOf === undefined ? {} : { servesTenant: node.variantOf }),
        ...(node.variants === undefined
          ? {}
          : { tenants: Object.keys(node.variants.byTenant).sort() }),
      })),
    routes: [...graph.routes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({
        id: node.id,
        method: node.method,
        path: node.path,
        module: node.module,
        handler: node.handler,
        controller: node.controller ?? null,
        contracts: { ...node.contracts },
      })),
    events: [...graph.events]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({ id: node.id, name: node.name, module: node.module })),
    workflows: [...graph.workflows]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({
        id: node.id,
        name: node.name,
        steps: [...node.steps],
        trigger: node.trigger,
      })),
    queues: [...graph.queues]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => ({ id: node.id, name: node.name, workers: node.workers })),
    diagnostics: [...input.issues]
      .sort((a, b) => a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message))
      .map((issue) => ({
        rule: issue.rule,
        severity: issue.severity,
        message: issue.message,
        fix: issue.fix,
        location: issue.location ?? null,
      })),
  }
}

const BANNER = [
  "// ─────────────────────────────────────────────────────────────────────────────",
  "// AUTO generated dont edit",
  "//",
  "// Written by `lattice build` from the Application Graph.",
  "// Every edit is overwritten on the next build — change your modules instead.",
  "// ─────────────────────────────────────────────────────────────────────────────",
]

/**
 * Renders the metadata file, comment banner and all.
 *
 * The banner is a real `//` comment, which makes the file JSONC rather than strict JSON —
 * editors, `tsconfig`-style loaders and this package's {@link parseJsonc} read it fine, but a
 * bare `JSON.parse` will not. The same warning is repeated in a `"//"` key so a consumer that
 * strips comments still sees it.
 */
export function renderMetadata(metadata: AppMetadata): string {
  return `${BANNER.join("\n")}\n${JSON.stringify(metadata, null, 2)}\n`
}
