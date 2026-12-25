import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { defineCommand, ExitCode } from "../command.js"
import { loadProject } from "../project/project.js"
import { color } from "../ui/color.js"

/** Runs the built application. */
export const startCommand = defineCommand({
  name: "start",
  summary: "Run the built application.",
  description:
    "Starts the compiled entry point with NODE_ENV=production. Signals are forwarded, so the runtime's graceful shutdown runs rather than the process being killed outright.",
  flags: {
    entry: { type: "string", short: "e", placeholder: "file", description: "Compiled entry file." },
  },
  examples: ["lattice start", "lattice start --entry=dist/main.js"],

  async run({ args, cwd, err }) {
    const project = await loadProject(cwd)
    const configured =
      (args.flags["entry"] as string | undefined) ?? guess(project.outDir, project.config.entry)
    const entryPath = isAbsolute(configured) ? configured : join(project.root, configured)

    if (!existsSync(entryPath)) {
      err(color.red(`  Nothing to start at ${entryPath}.`))
      err(color.gray("  Compile first, or pass --entry with the built file."))
      return ExitCode.Usage
    }

    const aotManifest = join(project.outDir, "aot.manifest.json")
    const child = spawn(process.execPath, [entryPath, ...args.passthrough], {
      cwd: project.root,
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: process.env["NODE_ENV"] ?? "production",
        ...(existsSync(aotManifest) ? { LATTICE_AOT_MANIFEST: aotManifest } : {}),
      },
    })

    const onSigint = (): void => {
      child.kill("SIGINT")
    }
    const onSigterm = (): void => {
      child.kill("SIGTERM")
    }
    process.on("SIGINT", onSigint)
    process.on("SIGTERM", onSigterm)

    try {
      const code = await new Promise<number>((resolve) => {
        child.once("error", (error) => {
          err(color.red(`  Failed to start ${entryPath}: ${error.message}`))
          resolve(1)
        })
        child.once("exit", (exitCode, signal) => {
          if (signal !== null) {
            resolve(1)
            return
          }
          resolve(exitCode ?? 0)
        })
      })

      return code === 0 ? ExitCode.Ok : ExitCode.Failure
    } finally {
      process.off("SIGINT", onSigint)
      process.off("SIGTERM", onSigterm)
    }
  },
})

function guess(outDir: string, entry: string | undefined): string {
  if (entry === undefined) return join(outDir, "main.js")
  return join(outDir, entry.replace(/^src\//, "").replace(/\.(ts|mts|cts)$/, ".js"))
}
