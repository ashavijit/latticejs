import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { ExitCode, run, setColorEnabled } from "@latticejs/cli"
import { beforeAll, describe, expect, it } from "vitest"

const coreDist = fileURLToPath(new URL("../../core/dist/index.js", import.meta.url))
const eventsDist = fileURLToPath(new URL("../../events/dist/index.js", import.meta.url))
const dataDist = fileURLToPath(new URL("../../data/dist/index.js", import.meta.url))

beforeAll(() => setColorEnabled(false))

async function invoke(argv: readonly string[], cwd: string) {
  const out: string[] = []
  const err: string[] = []
  const code = await run({
    argv,
    cwd,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  })
  return { code, stdout: out.join("\n"), stderr: err.join("\n") }
}

describe("Phase 4 CLI commands", () => {
  it("supports lattice build --static, graph --format=html, and lattice asyncapi", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-phase4-cli-"))
    try {
      mkdirSync(join(dir, "src"), { recursive: true })
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "phase4-app", version: "1.0.0", type: "module" }),
      )
      writeFileSync(
        join(dir, "src", "app.ts"),
        `import { Injectable, Module } from "@latticejs/core"
@Injectable()
export class Mailer {}
@Module({ name: "app", providers: [Mailer] })
export class AppModule {}
`,
      )
      writeFileSync(
        join(dir, "lattice.config.js"),
        `import { defineModule, defineService } from ${JSON.stringify(coreDist)}
import { string } from ${JSON.stringify(dataDist)}
import { EventsModule, event } from ${JSON.stringify(eventsDist)}
const Ping = event("Ping", { msg: string() })
const Mailer = defineService({ name: "Mailer", factory: () => ({}) })
const AppModule = defineModule({
  name: "app",
  imports: [EventsModule.forRoot({ events: [Ping] })],
  providers: [Mailer],
})
export default { root: AppModule }
`,
      )

      const builtStatic = await invoke(["build", "--static"], dir)
      expect(builtStatic.code).toBe(ExitCode.Ok)
      expect(existsSync(join(dir, "dist", "aot.manifest.json"))).toBe(true)
      const manifest = JSON.parse(readFileSync(join(dir, "dist", "aot.manifest.json"), "utf8")) as {
        checksum: string
        order: string[]
      }
      expect(manifest.checksum.startsWith("sha256:")).toBe(true)
      expect(manifest.order).toContain("provider:app/Mailer")

      const htmlOut = join(dir, "dist", "graph.html")
      const htmlRes = await invoke(["graph", "--format=html", `--out=${htmlOut}`], dir)
      expect(htmlRes.code).toBe(ExitCode.Ok)
      expect(readFileSync(htmlOut, "utf8")).toContain("LatticeJS Devtools")

      const asyncRes = await invoke(["asyncapi"], dir)
      expect(asyncRes.code).toBe(ExitCode.Ok)
      const asyncDoc = JSON.parse(asyncRes.stdout) as {
        asyncapi: string
        channels: Record<string, unknown>
      }
      expect(asyncDoc.asyncapi).toBe("3.0.0")
      expect(asyncDoc.channels["event_Ping"]).toBeDefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
