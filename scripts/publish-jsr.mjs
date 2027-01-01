import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const STAGE_DIR = join(ROOT, ".jsr-dist")
const JSR_NAME = "@latticejs/latticejs"
const INCLUDED_PACKAGES = ["core", "data", "http"]

const args = new Set(process.argv.slice(2))
const dryRun = args.has("--dry-run")
const allowSlowTypes = args.has("--allow-slow-types")

function toPosix(p) {
  return p.split("\\").join("/")
}

function walkTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      walkTsFiles(full, out)
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      out.push(full)
    }
  }
  return out
}

function rewriteInternalImports(filePath) {
  const source = readFileSync(filePath, "utf8")
  const dir = dirname(filePath)
  let next = source.replace(
    /((?:from|import)\s*["'])(?:@latticejs\/|latticejs-)(core|data|http)(["'])/g,
    (_match, prefix, targetPkg, suffix) => {
      const targetIndex = join(STAGE_DIR, targetPkg, "index.ts")
      let rel = toPosix(relative(dir, targetIndex))
      if (!rel.startsWith(".")) {
        rel = `./${rel}`
      }
      return `${prefix}${rel}${suffix}`
    },
  )
  next = next.replace(/((?:from|import)\s*["'])(\.\.?\/[^"']+)\.js(["'])/g, (match, p1, p2, p3) => {
    const candidate = resolve(dir, `${p2}.ts`)
    return existsSync(candidate) ? `${p1}${p2}.ts${p3}` : match
  })
  if (next !== source) {
    writeFileSync(filePath, next, "utf8")
  }
}

function stageSinglePackage() {
  const metaPkg = JSON.parse(readFileSync(join(ROOT, "packages/latticejs/package.json"), "utf8"))

  rmSync(STAGE_DIR, { recursive: true, force: true })
  mkdirSync(STAGE_DIR, { recursive: true })

  for (const pkg of INCLUDED_PACKAGES) {
    cpSync(join(ROOT, "packages", pkg, "src"), join(STAGE_DIR, pkg), {
      recursive: true,
      filter: (src) => !src.endsWith(".test.ts") && !src.includes(`${join("src", "tests")}`),
    })
  }

  for (const file of walkTsFiles(STAGE_DIR)) {
    rewriteInternalImports(file)
  }

  writeFileSync(
    join(STAGE_DIR, "index.ts"),
    [
      "/**",
      " * LatticeJS — a modular TypeScript application runtime centered on the Application Graph.",
      " *",
      " * Re-exports {@link module:core}, {@link module:data}, and {@link module:http}.",
      " *",
      " * @example",
      " * ```ts",
      ' * import { Application, Injectable, Module } from "@latticejs/latticejs/core"',
      ' * import { Controller, Get, HttpModule } from "@latticejs/latticejs/http"',
      " *",
      " * @Injectable()",
      " * class HealthService {",
      " *   status(): { ok: boolean } { return { ok: true } }",
      " * }",
      " *",
      ' * @Controller("/ping")',
      " * class PingController {",
      " *   static deps = [HealthService]",
      " *   constructor(private readonly health: HealthService) {}",
      " *   @Get() ping(): { ok: boolean } { return this.health.status() }",
      " * }",
      " *",
      " * @Module({ imports: [HttpModule.forRoot({ port: 3000 })], providers: [HealthService], controllers: [PingController] })",
      " * class AppModule {}",
      " * ```",
      " * @module",
      " */",
      'export * from "./core/index.ts"',
      'export * from "./data/index.ts"',
      'export * from "./http/index.ts"',
      "",
    ].join("\n"),
    "utf8",
  )
  writeFileSync(
    join(STAGE_DIR, "core.ts"),
    [
      "/**",
      " * Core runtime: `Application`, modules, five-scope DI, lifecycle hooks, context, tenancy, logger, config, errors, and the Application Graph IR.",
      " * @module core",
      " */",
      'export * from "./core/index.ts"',
      "",
    ].join("\n"),
    "utf8",
  )
  writeFileSync(
    join(STAGE_DIR, "data.ts"),
    [
      "/**",
      " * Contracts (DTO schemas & JSON Schema 2020-12), Standard Schema interop, cache manager, database transactions, and layered config.",
      " * @module data",
      " */",
      'export * from "./data/index.ts"',
      "",
    ].join("\n"),
    "utf8",
  )
  writeFileSync(
    join(STAGE_DIR, "http.ts"),
    [
      "/**",
      " * Radix router, controllers, request pipeline, built-in middleware, Node HTTP adapter, health probes, OpenAPI 3.1, and RFC 6455 WebSockets.",
      " * @module http",
      " */",
      'export * from "./http/index.ts"',
      "",
    ].join("\n"),
    "utf8",
  )

  const readmePath = existsSync(join(ROOT, "packages/latticejs/README.md"))
    ? join(ROOT, "packages/latticejs/README.md")
    : join(ROOT, "README.md")
  if (existsSync(readmePath)) {
    cpSync(readmePath, join(STAGE_DIR, "README.md"))
  }

  const jsrConfig = {
    name: JSR_NAME,
    version: metaPkg.version,
    license: metaPkg.license ?? "MIT",
    exports: {
      ".": "./index.ts",
      "./core": "./core.ts",
      "./data": "./data.ts",
      "./http": "./http.ts",
    },
    publish: {
      include: [
        "index.ts",
        "core.ts",
        "data.ts",
        "http.ts",
        "core",
        "data",
        "http",
        "README.md",
        "jsr.json",
      ],
      exclude: ["**/*.test.ts"],
    },
  }
  writeFileSync(join(STAGE_DIR, "jsr.json"), `${JSON.stringify(jsrConfig, null, 2)}\n`, "utf8")

  return jsrConfig
}

async function isPublishedOnJsr(name, version) {
  try {
    const res = await fetch(`https://jsr.io/${name}/meta.json`)
    if (res.status === 404) {
      return false
    }
    if (!res.ok) {
      throw new Error(`Unexpected status ${res.status} from JSR for ${name}`)
    }
    const meta = await res.json()
    return Boolean(meta.versions && Object.hasOwn(meta.versions, version))
  } catch (err) {
    if (dryRun) {
      process.stdout.write(
        `warning: could not check JSR metadata for ${name}: ${err instanceof Error ? err.message : String(err)}\n`,
      )
      return false
    }
    throw err
  }
}

async function main() {
  const jsr = stageSinglePackage()

  if (!dryRun && (await isPublishedOnJsr(jsr.name, jsr.version))) {
    process.stdout.write(`skip ${jsr.name}@${jsr.version} (already on JSR)\n`)
    return
  }

  const cmdArgs = ["--yes", "jsr", "publish", "--allow-dirty"]
  if (dryRun) {
    cmdArgs.push("--dry-run")
  }
  if (allowSlowTypes) {
    cmdArgs.push("--allow-slow-types")
  }

  process.stdout.write(`${dryRun ? "dry-run" : "publish"} ${jsr.name}@${jsr.version} (.jsr-dist)\n`)
  const result = spawnSync("npx", cmdArgs, {
    cwd: STAGE_DIR,
    stdio: "inherit",
    env: process.env,
  })

  if (result.status !== 0) {
    process.exitCode = result.status ?? 1
  }
}

await main()
