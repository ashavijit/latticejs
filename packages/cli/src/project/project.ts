import { existsSync, readFileSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { Application, type ApplicationGraph, type GraphIssue } from "@latticejs/core"
import { type LatticeConfig, resolveRoot } from "./config.js"

/** Where a project lives and what it declared. */
export interface Project {
  readonly root: string
  readonly configPath: string
  readonly config: LatticeConfig
  readonly packageJson: { name: string; version: string }
  readonly outDir: string
}

export class ProjectError extends Error {
  readonly hint: string

  constructor(message: string, hint: string) {
    super(message)
    this.name = "ProjectError"
    this.hint = hint
  }
}

const CONFIG_NAMES = [
  "lattice.config.ts",
  "lattice.config.mts",
  "lattice.config.js",
  "lattice.config.mjs",
]

/** Walks up from `from` looking for a lattice config file. */
export function findConfig(from: string = process.cwd()): string | undefined {
  let current = resolve(from)

  for (;;) {
    for (const name of CONFIG_NAMES) {
      const candidate = join(current, name)
      if (existsSync(candidate)) return candidate
    }

    const parent = dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

/**
 * Loads the project rooted at or above `from`.
 *
 * @throws {ProjectError} When no config exists, or the config does not name a root module.
 */
export async function loadProject(from: string = process.cwd()): Promise<Project> {
  const configPath = findConfig(from)

  if (configPath === undefined) {
    throw new ProjectError(
      "No lattice.config.ts found in this directory or any parent.",
      "Run `lattice new <name>` to scaffold a project, or add a lattice.config.ts that exports `defineLatticeConfig({ root })`.",
    )
  }

  const root = dirname(configPath)

  let loaded: { default?: LatticeConfig }
  try {
    loaded = (await import(pathToFileURL(configPath).href)) as { default?: LatticeConfig }
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_UNKNOWN_FILE_EXTENSION") {
      throw new ProjectError(
        `${configPath} is TypeScript, and this Node process cannot import it directly.`,
        'Run the CLI through a TypeScript runner — NODE_OPTIONS="--import tsx" lattice … — or write the config as lattice.config.js.',
      )
    }
    throw new ProjectError(
      `Could not load ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      "The config file is imported as an ES module; fix the error inside it.",
    )
  }

  const config = loaded.default

  if (config === undefined || config.root === undefined) {
    throw new ProjectError(
      `${configPath} does not export a configuration with a \`root\` module.`,
      "Export the result of `defineLatticeConfig({ root: () => import('./src/app.module.js').then((m) => m.AppModule) })` as the default export.",
    )
  }

  return {
    root,
    configPath,
    config,
    packageJson: readPackageJson(root),
    outDir: isAbsolute(config.outDir ?? "dist")
      ? (config.outDir as string)
      : join(root, config.outDir ?? "dist"),
  }
}

/**
 * Builds the application graph without constructing anything.
 *
 * Inspecting a project must not have side effects, so this never instantiates providers, runs
 * lifecycle hooks or binds a transport.
 */
export async function inspectProject(
  project: Project,
  options: { allowInvalid?: boolean } = {},
): Promise<{ graph: ApplicationGraph; issues: readonly GraphIssue[] }> {
  const root = await resolveRoot(project.config)
  return Application.inspect(root, {
    silent: true,
    shutdownHooks: false,
    ...(options.allowInvalid === undefined ? {} : { allowInvalid: options.allowInvalid }),
  })
}

function readPackageJson(root: string): { name: string; version: string } {
  const path = join(root, "package.json")
  if (!existsSync(path)) return { name: "app", version: "0.0.0" }

  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { name?: string; version?: string }
    return { name: parsed.name ?? "app", version: parsed.version ?? "0.0.0" }
  } catch {
    return { name: "app", version: "0.0.0" }
  }
}
