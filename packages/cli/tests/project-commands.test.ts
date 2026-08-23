import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { ExitCode, METADATA_FILE, parseJsonc, run, setColorEnabled } from "@latticejs/cli"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

beforeAll(() => setColorEnabled(false))

const repo = fileURLToPath(new URL("../../..", import.meta.url))
const coreDist = pathToFileURL(join(repo, "packages/core/dist/index.js")).href
const httpDist = pathToFileURL(join(repo, "packages/http/dist/index.js")).href

/**
 * A real project on disk, declared in plain JavaScript against the built packages, so the CLI
 * exercises its actual load path — find the config, import it, inspect the graph — rather
 * than a mocked project object.
 */
function scaffold(dir: string, options: { exportGreeter: boolean }): void {
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name: "probe-app", version: "9.9.9", type: "module" }, null, 2)}\n`,
  )
  writeFileSync(
    join(dir, "lattice.config.js"),
    `import { defineModule, defineService } from ${JSON.stringify(coreDist)}
import { HttpModule, routes } from ${JSON.stringify(httpDist)}

const Greeter = defineService({ name: "Greeter", factory: () => ({ hi: () => "hi" }) })

const api = routes("/hello").get("/", () => ({ ok: true }))

const AppModule = defineModule({
  name: "app",
  imports: [HttpModule.forRoot({ routes: [api] })],
  providers: [Greeter],
  ${options.exportGreeter ? "exports: [Greeter]," : ""}
})

export default { entry: "src/main.js", root: AppModule }
`,
  )
}

async function invoke(argv: readonly string[], cwd: string) {
  const stdout: string[] = []
  const stderr: string[] = []
  const code = await run({
    argv,
    cwd,
    out: (line) => stdout.push(line),
    err: (line) => stderr.push(line),
  })
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") }
}

describe("commands against a real project", () => {
  let clean: string
  let noisy: string

  beforeAll(() => {
    clean = mkdtempSync(join(tmpdir(), "lattice-proj-"))
    noisy = mkdtempSync(join(tmpdir(), "lattice-proj-"))
    scaffold(clean, { exportGreeter: true })
    scaffold(noisy, { exportGreeter: false })
  })

  afterAll(() => {
    rmSync(clean, { recursive: true, force: true })
    rmSync(noisy, { recursive: true, force: true })
  })

  it("lists the routing table", async () => {
    const { code, stdout } = await invoke(["routes"], clean)

    expect(code).toBe(ExitCode.Ok)
    expect(stdout).toContain("GET")
    expect(stdout).toContain("/hello")
    // /hello plus the three built-in health probes
    expect(stdout).toContain("4 routes")
  })

  it("filters routes and emits JSON for scripts", async () => {
    const { code, stdout } = await invoke(["routes", "--json", "--filter=hello"], clean)

    expect(code).toBe(ExitCode.Ok)
    const routes = JSON.parse(stdout) as { id: string }[]
    expect(routes.map((route) => route.id)).toEqual(["route:GET /hello"])
  })

  it("renders the graph as tree, mermaid and json", async () => {
    const tree = await invoke(["graph"], clean)
    expect(tree.code).toBe(ExitCode.Ok)
    expect(tree.stdout).toContain("app")
    expect(tree.stdout).toContain("Greeter")

    const mermaid = await invoke(["graph", "--format=mermaid"], clean)
    expect(mermaid.stdout).toContain("graph TD")

    const json = await invoke(["graph", "-f", "json"], clean)
    const graph = JSON.parse(json.stdout) as { routes: { id: string }[] }
    expect(graph.routes.map((route) => route.id)).toContain("route:GET /hello")
  })

  it("lists modules with their shape", async () => {
    const { code, stdout } = await invoke(["modules"], clean)

    expect(code).toBe(ExitCode.Ok)
    expect(stdout).toContain("app")
    expect(stdout).toContain("MODULE")
  })

  it("gives a clean project a clean bill of health", async () => {
    const { code, stdout } = await invoke(["doctor"], clean)

    expect(code).toBe(ExitCode.Ok)
    expect(stdout).toContain("Everything checks out")
  })

  it("reports warnings with exit 3, and --strict escalates them to failure", async () => {
    const relaxed = await invoke(["doctor"], noisy)
    expect(relaxed.code).toBe(ExitCode.Diagnostics)
    expect(relaxed.stdout).toContain("never injected")

    const strict = await invoke(["doctor", "--strict"], noisy)
    expect(strict.code).toBe(ExitCode.Failure)
  })

  it("builds the artifacts and the metadata file", async () => {
    const { code, stdout } = await invoke(["build"], clean)

    expect(code).toBe(ExitCode.Ok)
    expect(stdout).toContain("graph.json")

    for (const artifact of ["graph.json", "routes.json", "providers.json", "schemas.json"]) {
      expect(existsSync(join(clean, "dist", artifact))).toBe(true)
    }

    const metadata = parseJsonc<{
      project: { name: string; version: string }
      counts: { routes: number }
      "//": string[]
    }>(readFileSync(join(clean, METADATA_FILE), "utf8"))

    expect(metadata.project).toMatchObject({ name: "probe-app", version: "9.9.9" })
    expect(metadata.counts.routes).toBe(4)
    expect(metadata["//"][0]).toContain("AUTO GENERATED")
  })

  it("shows project details in info", async () => {
    const { code, stdout } = await invoke(["info"], clean)

    expect(code).toBe(ExitCode.Ok)
    expect(stdout).toContain("probe-app@9.9.9")
    expect(stdout).toContain("Project detected")
  })

  it("explains a config that fails to import", async () => {
    const broken = mkdtempSync(join(tmpdir(), "lattice-broken-"))

    try {
      writeFileSync(join(broken, "lattice.config.js"), 'throw new Error("config exploded")\n')

      const { code, stderr } = await invoke(["routes"], broken)
      expect(code).toBe(ExitCode.Failure)
      expect(stderr).toContain("config exploded")
      expect(stderr).toContain("imported as an ES module")
    } finally {
      rmSync(broken, { recursive: true, force: true })
    }
  })
})
