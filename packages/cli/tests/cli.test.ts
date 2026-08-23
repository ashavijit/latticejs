import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  buildMetadata,
  ExitCode,
  METADATA_FILE,
  parseArgs,
  parseJsonc,
  renderMetadata,
  renderSchematic,
  run,
  setColorEnabled,
  stripJsonComments,
  suggest,
  toKebabCase,
  toPascalCase,
} from "@latticejs/cli"
import { beforeAll, describe, expect, it } from "vitest"

beforeAll(() => setColorEnabled(false))

function capture(): { lines: string[]; out: (line: string) => void } {
  const lines: string[] = []
  return { lines, out: (line) => lines.push(line) }
}

async function invoke(argv: readonly string[], cwd?: string) {
  const stdout = capture()
  const stderr = capture()
  const code = await run({
    argv,
    ...(cwd === undefined ? {} : { cwd }),
    out: stdout.out,
    err: stderr.out,
  })
  return { code, stdout: stdout.lines.join("\n"), stderr: stderr.lines.join("\n") }
}

describe("argument parsing", () => {
  const specs = {
    format: { type: "enum", choices: ["tree", "json"], default: "tree", description: "" },
    port: { type: "number", short: "p", description: "" },
    watch: { type: "boolean", default: true, description: "" },
    name: { type: "string", description: "" },
  } as const

  it("reads long, short, inline and negated forms", () => {
    const parsed = parseArgs(["--format=json", "-p", "8080", "--no-watch", "--name", "api"], specs)

    expect(parsed.flags).toEqual({ format: "json", port: 8080, watch: false, name: "api" })
  })

  it("collects positionals and passthrough separately", () => {
    const parsed = parseArgs(["resource", "users", "--", "--inspect"], specs)

    expect(parsed.positionals).toEqual(["resource", "users"])
    expect(parsed.passthrough).toEqual(["--inspect"])
  })

  it("rejects an unknown flag rather than ignoring it", () => {
    expect(() => parseArgs(["--fromat=json"], specs)).toThrowError(/Unknown flag/)
  })

  it("rejects a value outside the allowed choices", () => {
    expect(() => parseArgs(["--format=yaml"], specs)).toThrowError(/expects one of/)
  })

  it("rejects a flag whose value is missing", () => {
    expect(() => parseArgs(["--name"], specs)).toThrowError(/needs a value/)
  })

  it("rejects a non-numeric value for a number flag", () => {
    expect(() => parseArgs(["--port=abc"], specs)).toThrowError(/expects a number/)
  })

  it("suggests a near miss", () => {
    expect(suggest("rotues", ["routes", "modules"])).toBe('Did you mean "routes"?')
    expect(suggest("zzzzzzzz", ["routes"])).toBeUndefined()
  })
})

describe("help and version", () => {
  it("lists every command with no arguments", async () => {
    const { code, stdout } = await invoke([])

    expect(code).toBe(ExitCode.Ok)
    for (const name of ["new", "generate", "dev", "build", "start", "graph", "routes", "doctor"]) {
      expect(stdout).toContain(name)
    }
  })

  it("shows usage, options and examples for one command", async () => {
    const { stdout } = await invoke(["help", "routes"])

    expect(stdout).toContain("lattice routes")
    expect(stdout).toContain("--method")
    expect(stdout).toContain("EXAMPLES")
  })

  it("reports the version", async () => {
    const { stdout } = await invoke(["--version"])
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it("suggests a command on a typo and exits with a usage code", async () => {
    const { code, stderr } = await invoke(["rotues"])

    expect(code).toBe(ExitCode.Usage)
    expect(stderr).toContain('Did you mean "routes"?')
  })
})

describe("generate", () => {
  it("renders a resource as four conventional files", () => {
    const files = renderSchematic("resource", "user-profile", "src")

    expect(files.map((file) => file.path)).toEqual([
      "src/user-profile/user-profile.dto.ts",
      "src/user-profile/user-profile.service.ts",
      "src/user-profile/user-profile.controller.ts",
      "src/user-profile/user-profile.module.ts",
    ])

    const controller = files.find((file) => file.path.endsWith(".controller.ts"))?.contents ?? ""
    expect(controller).toContain("static deps = [UserProfileService]")
    expect(controller).toContain("@Contract({ body: CreateUserProfile")
    expect(controller).not.toContain("@Inject(")
  })

  it("normalises names", () => {
    expect(toPascalCase("user-profile")).toBe("UserProfile")
    expect(toKebabCase("UserProfile")).toBe("user-profile")
  })

  it("writes files and refuses to clobber them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-gen-"))

    try {
      const first = await invoke(["generate", "service", "billing"], dir)
      expect(first.code).toBe(ExitCode.Ok)
      expect(existsSync(join(dir, "src/billing/billing.service.ts"))).toBe(true)

      const second = await invoke(["generate", "service", "billing"], dir)
      expect(second.code).toBe(ExitCode.Failure)
      expect(second.stderr).toContain("already exist")

      const forced = await invoke(["generate", "service", "billing", "--force"], dir)
      expect(forced.code).toBe(ExitCode.Ok)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("accepts a flag in kebab-case or camelCase", () => {
    const specs = { dryRun: { type: "boolean", description: "" } } as const

    expect(parseArgs(["--dry-run"], specs).flags["dryRun"]).toBe(true)
    expect(parseArgs(["--dryRun"], specs).flags["dryRun"]).toBe(true)
    expect(parseArgs(["--no-dry-run"], specs).flags["dryRun"]).toBe(false)
  })

  it("writes nothing on a dry run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-dry-"))

    try {
      const { code, stdout } = await invoke(["generate", "module", "orders", "--dry-run"], dir)

      expect(code).toBe(ExitCode.Ok)
      expect(stdout).toContain("would write")
      expect(existsSync(join(dir, "src/orders/orders.module.ts"))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("rejects an unknown schematic with a suggestion", async () => {
    const { code, stderr } = await invoke(["generate", "controler", "users"])

    expect(code).toBe(ExitCode.Usage)
    expect(stderr).toContain('Did you mean "controller"?')
  })
})

describe("new", () => {
  it("scaffolds a project that has everything needed to run", async () => {
    const parent = mkdtempSync(join(tmpdir(), "lattice-new-"))

    try {
      const { code } = await invoke(["new", "my-api"], parent)
      const root = join(parent, "my-api")

      expect(code).toBe(ExitCode.Ok)
      for (const file of [
        "package.json",
        "tsconfig.json",
        "lattice.config.ts",
        "src/main.ts",
        "src/app.module.ts",
        "src/users/users.controller.ts",
      ]) {
        expect(existsSync(join(root, file))).toBe(true)
      }

      const config = readFileSync(join(root, "lattice.config.ts"), "utf8")
      expect(config).toContain("defineLatticeConfig")

      const gitignore = readFileSync(join(root, ".gitignore"), "utf8")
      expect(gitignore).toContain(METADATA_FILE)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })

  it("refuses to scaffold into a non-empty directory", async () => {
    const parent = mkdtempSync(join(tmpdir(), "lattice-new-"))

    try {
      mkdirSync(join(parent, "taken"))
      writeFileSync(join(parent, "taken", "file.txt"), "x")

      const { code, stderr } = await invoke(["new", "taken"], parent)
      expect(code).toBe(ExitCode.Failure)
      expect(stderr).toContain("not empty")
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})

describe("no project", () => {
  it("explains what to do when there is no config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-bare-"))

    try {
      const { code, stderr } = await invoke(["routes"], dir)

      expect(code).toBe(ExitCode.Failure)
      expect(stderr).toContain("No lattice.config.ts")
      expect(stderr).toContain("lattice new")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("still reports environment information", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lattice-bare-"))

    try {
      const { code, stdout } = await invoke(["info"], dir)

      expect(code).toBe(ExitCode.Ok)
      expect(stdout).toContain("LatticeJS")
      expect(stdout).toContain("not found")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("JSONC", () => {
  it("strips line and block comments without touching strings", () => {
    const text = `{
      // a comment
      "url": "https://example.com//path", /* inline */
      "n": 1
    }`

    expect(parseJsonc<{ url: string; n: number }>(text)).toEqual({
      url: "https://example.com//path",
      n: 1,
    })
  })

  it("preserves character offsets so parse errors still point at the right place", () => {
    const text = '{ // x\n"a":1 }'
    expect(stripJsonComments(text)).toHaveLength(text.length)
  })
})

describe("app.config.metadata.json", () => {
  const graph = {
    version: 1,
    root: "module:app",
    modules: [
      {
        id: "module:app",
        name: "app",
        global: false,
        internal: false,
        imports: [],
        providers: ["provider:app/UserService"],
        controllers: ["provider:app/UserController"],
        exports: [],
      },
      {
        id: "module:http",
        name: "http",
        global: false,
        internal: true,
        imports: [],
        providers: [],
        controllers: [],
        exports: [],
      },
    ],
    providers: [
      {
        id: "provider:app/UserService",
        name: "UserService",
        module: "module:app",
        kind: "class" as const,
        scope: "singleton" as const,
        visibility: "internal" as const,
        role: "provider" as const,
        implementation: "UserService",
        dependencies: [],
        internal: false,
        variants: undefined,
        variantOf: undefined,
      },
      {
        id: "provider:app/UserController",
        name: "UserController",
        module: "module:app",
        kind: "class" as const,
        scope: "singleton" as const,
        visibility: "internal" as const,
        role: "controller" as const,
        implementation: "UserController",
        dependencies: ["provider:app/UserService"],
        internal: false,
        variants: undefined,
        variantOf: undefined,
      },
    ],
    routes: [
      {
        id: "route:GET /users",
        method: "GET",
        path: "/users",
        module: "module:app",
        controller: "provider:app/UserController",
        handler: "findAll",
        contracts: { response: "User" },
      },
    ],
    events: [],
    workflows: [],
    queues: [],
    dependencies: [],
  }

  const metadata = buildMetadata({
    graph,
    issues: [
      {
        rule: "unused-provider",
        severity: "warning",
        code: "LATTICE_INVALID_PROVIDER",
        message: "Orphan is never injected.",
        fix: "Remove it.",
        location: "provider:app/Orphan",
        trace: undefined,
      },
    ],
    project: { name: "my-api", version: "1.2.3", root: "/tmp/my-api", entry: "src/main.ts" },
    generator: { name: "@latticejs/cli", version: "0.1.0" },
    now: new Date("2026-08-22T10:00:00.000Z"),
  })

  it("carries the do-not-edit warning as a real comment banner", () => {
    const rendered = renderMetadata(metadata)

    expect(rendered.startsWith("//")).toBe(true)
    expect(rendered).toContain("AUTO generated dont edit")
    expect(rendered).toContain("lattice build")
  })

  it("repeats the warning inside the document, for comment-stripping readers", () => {
    expect(metadata["//"][0]).toContain("AUTO GENERATED")
  })

  it("round-trips through the JSONC reader", () => {
    const parsed = parseJsonc<typeof metadata>(renderMetadata(metadata))

    expect(parsed.project.name).toBe("my-api")
    expect(parsed.generatedAt).toBe("2026-08-22T10:00:00.000Z")
  })

  it("counts only what the developer wrote, not framework internals", () => {
    expect(metadata.counts).toEqual({
      modules: 1,
      providers: 1,
      controllers: 1,
      routes: 1,
      events: 0,
      workflows: 0,
      queues: 0,
      edges: 0,
      tenantVariants: 0,
    })
  })

  it("records routes with their contracts and diagnostics with their fix", () => {
    expect(metadata.routes[0]).toMatchObject({
      id: "route:GET /users",
      method: "GET",
      path: "/users",
      contracts: { response: "User" },
    })
    expect(metadata.diagnostics[0]).toMatchObject({
      rule: "unused-provider",
      severity: "warning",
      fix: "Remove it.",
    })
  })

  it("is deterministic for the same input", () => {
    const again = buildMetadata({
      graph,
      issues: [],
      project: { name: "my-api", version: "1.2.3", root: "/tmp/my-api", entry: "src/main.ts" },
      generator: { name: "@latticejs/cli", version: "0.1.0" },
      now: new Date("2026-08-22T10:00:00.000Z"),
    })

    expect(renderMetadata(again)).toBe(
      renderMetadata(
        buildMetadata({
          graph,
          issues: [],
          project: { name: "my-api", version: "1.2.3", root: "/tmp/my-api", entry: "src/main.ts" },
          generator: { name: "@latticejs/cli", version: "0.1.0" },
          now: new Date("2026-08-22T10:00:00.000Z"),
        }),
      ),
    )
  })
})
