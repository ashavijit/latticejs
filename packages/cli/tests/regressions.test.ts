import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  ArgError,
  color,
  ExitCode,
  parseArgs,
  parseJsonc,
  renderSchematic,
  run,
  setColorEnabled,
  stripAnsi,
  stripJsonComments,
  table,
} from "@latticejs/cli"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const repo = fileURLToPath(new URL("../../..", import.meta.url))
const coreDist = pathToFileURL(join(repo, "packages/core/dist/index.js")).href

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

describe("CLI parser, table, jsonc, new, generate regressions", () => {
  it("parseArgs guards Object.hasOwn, rejects --no-<non-boolean>, and rejects blank numbers", () => {
    const specs = {
      port: { type: "number" as const, description: "Port" },
      name: { type: "string" as const, description: "Name" },
      watch: { type: "boolean" as const, description: "Watch" },
    }

    expect(() => parseArgs(["--to-string"], specs)).toThrow(ArgError)
    expect(() => parseArgs(["--constructor"], specs)).toThrow(ArgError)
    expect(() => parseArgs(["--no-port"], specs)).toThrow("not a boolean")
    expect(() => parseArgs(["--no-name"], specs)).toThrow("not a boolean")
    expect(() => parseArgs(["--port="], specs)).toThrow("expects a number")
    expect(() => parseArgs(["--port=   "], specs)).toThrow("expects a number")
    expect(parseArgs(["--no-watch"], specs).flags.watch).toBe(false)
  })

  it("table truncate preserves ANSI escape sequences and resets color", () => {
    setColorEnabled(true)
    try {
      const rendered = table(
        [{ label: color.red("abcdefghijklm") }],
        [{ header: "LABEL", value: (r) => r.label, maxWidth: 6 }],
      )
      const dataLine = rendered.split("\n")[1] as string
      expect(stripAnsi(dataLine)).toBe("abcde…")
      expect(dataLine).toContain("\u001B[0m")
    } finally {
      setColorEnabled(false)
    }
  })

  it("stripJsonComments and parseJsonc reject unclosed block comments", () => {
    expect(() => stripJsonComments('{ /* unterminated "ok": 1 }')).toThrow(
      "Unterminated block comment",
    )
    expect(() => parseJsonc("/* never closed")).toThrow("Unterminated block comment")
  })

  it("new --template=saas scaffolds TenancyModule, uses basename package name, and avoids duplicate imports", async () => {
    const base = mkdtempSync(join(tmpdir(), "lattice-new-saas-"))
    try {
      const nestedTarget = join(base, "nested", "MyBillingApp")
      const res = await invoke(["new", nestedTarget, "--template=saas"], base)
      expect(res.code).toBe(ExitCode.Ok)

      const pkg = JSON.parse(readFileSync(join(nestedTarget, "package.json"), "utf8")) as {
        name: string
      }
      expect(pkg.name).toBe("my-billing-app")

      const appMod = readFileSync(join(nestedTarget, "src/app.module.ts"), "utf8")
      expect(appMod).toContain("TenancyModule.forRoot")
      expect(appMod).toContain("headerResolver")

      const ctrl = readFileSync(join(nestedTarget, "src/users/users.controller.ts"), "utf8")
      const httpImportMatches = ctrl.match(/from "@latticejs\/http"/g) ?? []
      expect(httpImportMatches).toHaveLength(1)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it("generate supports nested paths, sourceDir, valid UUIDs, and rejects invalid names", async () => {
    const nested = renderSchematic("service", "billing/invoices", "src")
    expect(nested[0]?.path).toBe("src/billing/invoices/invoices.service.ts")
    expect(nested[0]?.contents).toContain("export class InvoicesService")

    const ctrl = renderSchematic("controller", "orders", "src")
    expect(ctrl[0]?.contents).toContain("crypto.randomUUID()")

    expect(() => renderSchematic("service", "123invalid", "src")).toThrow("digit")
    expect(() => renderSchematic("service", "///", "src")).toThrow("empty")

    const dir = mkdtempSync(join(tmpdir(), "lattice-gen-srcdir-"))
    try {
      writeFileSync(
        join(dir, "lattice.config.js"),
        `import { defineModule } from ${JSON.stringify(coreDist)}
export default { root: defineModule({ name: "app" }), sourceDir: "app/src" }
`,
      )
      const res = await invoke(["generate", "service", "billing/invoices"], dir)
      expect(res.code).toBe(ExitCode.Ok)
      expect(existsSync(join(dir, "app/src/billing/invoices/invoices.service.ts"))).toBe(true)

      const bad = await invoke(["generate", "service", "123bad"], dir)
      expect(bad.code).toBe(ExitCode.Usage)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("CLI doctor, diff, impact, and graph regressions", () => {
  let dir: string

  beforeAll(() => {
    setColorEnabled(false)
    dir = mkdtempSync(join(tmpdir(), "lattice-devtools-cli-"))
    writeFileSync(
      join(dir, "package.json"),
      `${JSON.stringify({ name: "cli-test", version: "1.0.0", type: "module" }, null, 2)}\n`,
    )
    writeFileSync(
      join(dir, "lattice.config.js"),
      `import { defineModule, defineService } from ${JSON.stringify(coreDist)}
const Core = defineService({ name: "Core", factory: () => ({ ok: true }) })
const Consumer = defineService({ name: "Consumer", inject: [Core], factory: (c) => c })
const AppModule = defineModule({
  name: "app",
  providers: [Core, Consumer],
  exports: [Consumer],
})
export default { entry: "src/main.js", root: AppModule }
`,
    )
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("diff compares against baseline graph.json and supports --fail-on-change", async () => {
    const built = await invoke(["build"], dir)
    expect(built.code).toBe(ExitCode.Ok)

    const baselinePath = join(dir, "dist/graph.json")
    const clean = await invoke(["diff", baselinePath], dir)
    expect(clean.code).toBe(ExitCode.Ok)
    expect(clean.stdout).toContain("No graph changes")

    const modified = JSON.parse(readFileSync(baselinePath, "utf8")) as {
      providers: unknown[]
    }
    modified.providers.push({
      id: "provider:app/OldRemoved",
      name: "OldRemoved",
      module: "module:app",
      kind: "value",
      scope: "singleton",
      visibility: "internal",
      role: "provider",
      dependencies: [],
      internal: false,
    })
    const oldPath = join(dir, "old-graph.json")
    writeFileSync(oldPath, JSON.stringify(modified))

    const changed = await invoke(["diff", oldPath, "--fail-on-change", "--json"], dir)
    expect(changed.code).toBe(ExitCode.Failure)
    const diffJson = JSON.parse(changed.stdout) as { clean: boolean; removed: string[] }
    expect(diffJson.clean).toBe(false)
    expect(diffJson.removed).toContain("provider:app/OldRemoved")
  })

  it("impact shows dependents/dependencies for providers and surface for modules", async () => {
    const prov = await invoke(["impact", "provider:app/Core", "--json"], dir)
    expect(prov.code).toBe(ExitCode.Ok)
    const provJson = JSON.parse(prov.stdout) as {
      target: string
      dependents: string[]
      dependencies: string[]
    }
    expect(provJson.target).toBe("provider:app/Core")
    expect(provJson.dependents).toContain("provider:app/Consumer")

    const mod = await invoke(["impact", "module:app", "--json"], dir)
    expect(mod.code).toBe(ExitCode.Ok)
    const modJson = JSON.parse(mod.stdout) as { target: string; surface: string[] }
    expect(modJson.surface).toEqual(["provider:app/Consumer", "provider:app/Core"])
  })

  it("doctor reports all graph errors when invalid and includes devtools advisories", async () => {
    const broken = mkdtempSync(join(tmpdir(), "lattice-doctor-broken-"))
    try {
      writeFileSync(
        join(broken, "lattice.config.js"),
        `import { defineModule, defineService, token } from ${JSON.stringify(coreDist)}
const Missing = token("Missing")
const Broken = defineService({ name: "Broken", inject: [Missing], factory: (m) => m })
const Unused = defineService({ name: "Unused", factory: () => ({}) })
const AppModule = defineModule({ name: "app", providers: [Broken, Unused] })
export default { root: AppModule }
`,
      )
      const res = await invoke(["doctor", "--json"], broken)
      expect(res.code).toBe(ExitCode.Failure)
      const payload = JSON.parse(res.stdout) as {
        issues: { rule: string }[]
        advisories: unknown[]
      }
      expect(payload.issues.some((i) => i.rule === "unresolved-dependency")).toBe(true)
      expect(payload.issues.some((i) => i.rule === "unused-provider")).toBe(true)
      expect(Array.isArray(payload.advisories)).toBe(true)
    } finally {
      rmSync(broken, { recursive: true, force: true })
    }
  })

  it("graph escapes special characters in Mermaid/DOT labels and avoids node ID collisions", async () => {
    const tricky = mkdtempSync(join(tmpdir(), "lattice-graph-tricky-"))
    try {
      writeFileSync(
        join(tricky, "lattice.config.js"),
        `import { defineModule, defineService } from ${JSON.stringify(coreDist)}
const M1 = defineModule({ name: 'mod-a', providers: [defineService({ name: 'Svc "1"', factory: () => 1 })] })
const M2 = defineModule({ name: 'mod_a', providers: [defineService({ name: 'Svc \\\\2', factory: () => 2 })] })
const AppModule = defineModule({ name: "app", imports: [M1, M2] })
export default { root: AppModule }
`,
      )
      const mermaid = await invoke(["graph", "--format=mermaid"], tricky)
      expect(mermaid.code).toBe(ExitCode.Ok)
      expect(mermaid.stdout).toContain("module_mod_a")
      expect(mermaid.stdout).toContain("module_mod_a_2")

      const dot = await invoke(["graph", "--format=dot"], tricky)
      expect(dot.code).toBe(ExitCode.Ok)
      expect(dot.stdout).toContain('label="Svc \\"1\\""')
      expect(dot.stdout).toContain('label="Svc \\\\2"')
    } finally {
      rmSync(tricky, { recursive: true, force: true })
    }
  })
})
