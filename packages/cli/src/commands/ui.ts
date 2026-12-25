import { existsSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { createDevtoolsHandler } from "latticejs-devtools"
import { defineCommand, ExitCode } from "../command.js"
import { METADATA_FILE } from "../metadata/app-metadata.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

function readJsonIfExists(file: string): unknown {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown
  } catch {
    return null
  }
}

/** Launches the interactive local Devtools web explorer over the Application Graph. */
export const uiCommand = defineCommand({
  name: "ui",
  summary: "Start the interactive Devtools UI.",
  description:
    "Serves a local visual explorer over your Application Graph, routes, events, workflows, queues, and doctor findings.",
  flags: {
    port: { type: "number", short: "p", default: 4100, description: "Port to bind." },
    host: { type: "string", default: "127.0.0.1", description: "Host interface to bind." },
  },
  examples: ["lattice ui", "lattice ui --port=4200"],

  async run({ args, cwd, out }) {
    const project = await loadProject(cwd)
    const port = args.flags["port"] as number
    const host = args.flags["host"] as string

    const handler = createDevtoolsHandler({
      title: `LatticeJS Devtools — ${project.packageJson.name}`,
      getGraph: async () => (await inspectProject(project, { allowInvalid: true })).graph,
      getState: () => {
        const mem = process.memoryUsage()
        const artifactFiles = [
          "graph.json",
          "routes.json",
          "providers.json",
          "schemas.json",
          "aot.manifest.json",
        ]
        const artifacts = artifactFiles
          .map((file) => {
            const abs = join(project.outDir, file)
            if (!existsSync(abs)) return null
            return { file: `dist/${file}`, bytes: statSync(abs).size }
          })
          .filter((entry): entry is { file: string; bytes: number } => entry !== null)

        const metadataAbs = join(project.root, METADATA_FILE)
        if (existsSync(metadataAbs)) {
          artifacts.push({ file: METADATA_FILE, bytes: statSync(metadataAbs).size })
        }

        return {
          project: project.packageJson.name,
          version: project.packageJson.version,
          root: project.root,
          timestamp: new Date().toISOString(),
          process: {
            pid: process.pid,
            uptimeSec: Math.round(process.uptime()),
            nodeVersion: process.version,
            platform: process.platform,
            arch: process.arch,
            rssMb: +(mem.rss / 1024 / 1024).toFixed(1),
            heapUsedMb: +(mem.heapUsed / 1024 / 1024).toFixed(1),
          },
          aotManifest: readJsonIfExists(join(project.outDir, "aot.manifest.json")),
          artifacts,
        }
      },
    })

    const server = createServer((req, res) => {
      void handler(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(port, host, resolve)
    })

    const address = server.address()
    const boundPort = typeof address === "object" && address !== null ? address.port : port
    const url = `http://${host}:${boundPort}/__lattice`

    out()
    out(`  ${symbol.success()} ${color.bold("LatticeJS Devtools")} running at ${color.cyan(url)}`)
    out(`  ${color.gray("Press Ctrl+C to stop.")}`)
    out()

    await new Promise<void>((resolve) => {
      const close = (): void => {
        server.close(() => resolve())
      }
      process.once("SIGINT", close)
      process.once("SIGTERM", close)
    })

    return ExitCode.Ok
  },
})
