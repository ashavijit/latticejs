import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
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
    const entryPath = configured.startsWith("/") ? configured : join(project.root, configured)

    if (!existsSync(entryPath)) {
      err(color.red(`  Nothing to start at ${entryPath}.`))
      err(color.gray("  Compile first, or pass --entry with the built file."))
      return ExitCode.Usage
    }

    const child = spawn(process.execPath, [entryPath, ...args.passthrough], {
      cwd: project.root,
      stdio: "inherit",
      env: { ...process.env, NODE_ENV: process.env["NODE_ENV"] ?? "production" },
    })

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => child.kill(signal))
    }

    const code = await new Promise<number>((resolve) => {
      child.once("exit", (exitCode) => resolve(exitCode ?? 0))
    })

    return code === 0 ? ExitCode.Ok : ExitCode.Failure
  },
})

function guess(outDir: string, entry: string | undefined): string {
  if (entry === undefined) return join(outDir, "main.js")
  return join(outDir, entry.replace(/^src\//, "").replace(/\.(ts|mts|cts)$/, ".js"))
}
