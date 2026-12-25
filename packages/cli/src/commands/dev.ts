import { type ChildProcess, spawn } from "node:child_process"
import { existsSync, type FSWatcher, watch } from "node:fs"
import { createServer, type Server } from "node:http"
import { isAbsolute, join } from "node:path"
import { createDevtoolsHandler } from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

/** Runs the application, restarting it when source changes. */
export const devCommand = defineCommand({
  name: "dev",
  summary: "Run the application and restart on change.",
  description:
    "Starts the entry file and watches your source directories. Changes are debounced, and a restart waits for the previous process to exit so two servers never fight over the port.",
  flags: {
    entry: { type: "string", short: "e", placeholder: "file", description: "Entry file to run." },
    watch: {
      type: "string",
      short: "w",
      placeholder: "dir",
      description: "Directory to watch. Repeatable via config.",
    },
    debounce: {
      type: "number",
      default: 120,
      description: "Milliseconds to coalesce rapid changes.",
    },
    runner: {
      type: "string",
      default: "tsx",
      placeholder: "cmd",
      description: "Command used to run TypeScript.",
    },
    ui: {
      type: "boolean",
      description: "Mount the local Devtools UI server alongside the dev runner.",
    },
    uiPort: {
      type: "number",
      default: 4100,
      description: "Port for the Devtools UI when --ui is enabled.",
    },
  },
  examples: ["lattice dev", "lattice dev --entry=src/main.ts"],

  async run({ args, cwd, out, err }) {
    const project = await loadProject(cwd)
    const entry = (args.flags["entry"] as string | undefined) ?? project.config.entry

    if (entry === undefined) {
      err(color.red("  No entry file. Set `entry` in lattice.config.ts or pass --entry."))
      return ExitCode.Usage
    }

    const entryPath = isAbsolute(entry) ? entry : join(project.root, entry)
    if (!existsSync(entryPath)) {
      err(color.red(`  Entry file not found: ${entryPath}`))
      return ExitCode.Usage
    }

    const watched = [
      ...new Set(
        [
          ...(args.flags["watch"] === undefined ? [] : [args.flags["watch"] as string]),
          ...(project.config.watch ?? ["src"]),
        ]
          .map((directory) => (isAbsolute(directory) ? directory : join(project.root, directory)))
          .filter((directory) => existsSync(directory)),
      ),
    ]

    const runner = args.flags["runner"] as string
    const debounce = args.flags["debounce"] as number

    out()
    out(`  ${color.bold("LatticeJS")} ${color.gray("dev")}`)
    out(`  ${color.gray("entry  ")} ${entry}`)
    out(
      `  ${color.gray("watch  ")} ${watched.length === 0 ? color.gray("nothing") : watched.join(", ")}`,
    )
    out()

    let child: ChildProcess | undefined
    let restarting = false
    let waitingForExit = false
    let timer: NodeJS.Timeout | undefined
    const watchers: FSWatcher[] = []
    let uiServer: Server | undefined

    if (args.flags["ui"] === true) {
      const uiPort = args.flags["uiPort"] as number
      const handler = createDevtoolsHandler({
        title: `LatticeJS Devtools — ${project.packageJson.name}`,
        getGraph: async () => (await inspectProject(project, { allowInvalid: true })).graph,
        getState: () => ({ mode: "development", entry, timestamp: new Date().toISOString() }),
      })
      uiServer = createServer((req, res) => {
        void handler(req, res)
      })
      await new Promise<void>((resolve, reject) => {
        uiServer?.once("error", reject)
        uiServer?.listen(uiPort, "127.0.0.1", resolve)
      })
      out(`  ${color.gray("ui     ")} ${color.cyan(`http://127.0.0.1:${uiPort}/__lattice`)}`)
    }

    const start = (): void => {
      child = spawn(runner, [entryPath, ...args.passthrough], {
        cwd: project.root,
        stdio: "inherit",
        env: { ...process.env, LATTICE_ENV: "development" },
      })

      child.once("error", (error) => {
        err(color.red(`  Could not start "${runner}": ${error.message}`))
        err(color.gray("  Install it, or pass --runner with something that can run TypeScript."))
      })

      child.once("exit", (code, signal) => {
        if (restarting || signal === "SIGTERM") return
        if (code !== 0 && code !== null) {
          err(color.red(`  Process exited with code ${code}. Waiting for a change…`))
        }
      })
    }

    const restart = (reason: string): void => {
      if (timer !== undefined) clearTimeout(timer)

      timer = setTimeout(() => {
        out(`  ${symbol.arrow()} ${color.gray(`restarting — ${reason}`)}`)
        restarting = true

        if (waitingForExit) return

        const previous = child
        if (previous === undefined || previous.exitCode !== null || previous.signalCode !== null) {
          restarting = false
          start()
          return
        }

        waitingForExit = true
        previous.once("exit", () => {
          waitingForExit = false
          restarting = false
          start()
        })
        previous.kill("SIGTERM")
      }, debounce)
    }

    for (const directory of watched) {
      watchers.push(
        watch(directory, { recursive: true }, (_event, filename) => {
          if (filename === null || !/\.(ts|tsx|mts|cts|js|mjs|json)$/.test(filename)) return
          restart(filename)
        }),
      )
    }

    const shutdown = (): void => {
      restarting = true
      if (timer !== undefined) clearTimeout(timer)
      for (const watcher of watchers) watcher.close()
      uiServer?.close()
      child?.kill("SIGTERM")
    }

    process.once("SIGINT", () => {
      shutdown()
      process.exit(0)
    })
    process.once("SIGTERM", shutdown)

    start()

    await new Promise<void>(() => undefined)
    return ExitCode.Ok
  },
})
