import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { defineCommand, ExitCode } from "../command.js"
import { color, symbol } from "../ui/color.js"
import { type GeneratedFile, toKebabCase } from "./templates.js"

const TEMPLATES = ["minimal", "rest-api", "saas"] as const
type Template = (typeof TEMPLATES)[number]

/** Scaffolds a new project. */
export const newCommand = defineCommand({
  name: "new",
  summary: "Create a new LatticeJS project.",
  description: `Scaffolds a project that builds and runs immediately. Templates: ${TEMPLATES.join(", ")}.`,
  positionals: [{ name: "name", description: "Directory and package name.", required: true }],
  flags: {
    template: {
      type: "enum",
      short: "t",
      choices: [...TEMPLATES],
      default: "rest-api",
      description: "Which template to use.",
    },
    force: { type: "boolean", description: "Scaffold into a directory that is not empty." },
  },
  examples: ["lattice new my-api", "lattice new billing --template=saas"],

  async run({ args, cwd, out, err }) {
    const [name] = args.positionals

    if (name === undefined) {
      err(color.red("  Usage: lattice new <name>"))
      return ExitCode.Usage
    }

    const target = isAbsolute(name) ? name : resolve(cwd, name)
    const packageName = toKebabCase(basename(target)) || "app"

    if (existsSync(target) && readdirSync(target).length > 0 && args.flags["force"] !== true) {
      err(color.red(`  ${target} already exists and is not empty.`))
      err(color.gray("  Pass --force to scaffold into it anyway."))
      return ExitCode.Failure
    }

    const files = render(args.flags["template"] as Template, packageName)

    for (const file of files) {
      const path = join(target, file.path)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, file.contents)
    }

    out()
    out(`  ${symbol.success()} Created ${color.bold(packageName)} in ${color.gray(target)}`)
    out()
    for (const file of files) out(`    ${color.gray(file.path)}`)
    out()
    out(`  ${color.bold("Next:")}`)
    out(`    cd ${name}`)
    out("    pnpm install")
    out("    pnpm dev")
    out()

    return ExitCode.Ok
  },
})

function render(template: Template, name: string): readonly GeneratedFile[] {
  const files: GeneratedFile[] = [
    { path: "package.json", contents: packageJson(name) },
    { path: "tsconfig.json", contents: tsconfig() },
    { path: "lattice.config.ts", contents: latticeConfig() },
    { path: ".gitignore", contents: "node_modules/\ndist/\n.env\napp.config.metadata.json\n" },
    { path: "src/main.ts", contents: mainTs() },
    { path: "src/app.module.ts", contents: appModule(template) },
  ]

  if (template !== "minimal") {
    files.push(
      { path: "src/users/users.dto.ts", contents: usersDto() },
      { path: "src/users/users.service.ts", contents: usersService() },
      { path: "src/users/users.controller.ts", contents: usersController() },
      { path: "src/users/users.module.ts", contents: usersModule() },
    )
  }

  return files
}

function packageJson(name: string): string {
  return `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: {
        dev: "lattice dev",
        build: "lattice build && tsc",
        start: "lattice start",
        graph: "lattice graph",
        routes: "lattice routes",
        doctor: "lattice doctor",
      },
      dependencies: {
        "@latticejs/core": "^0.1.0",
        "@latticejs/data": "^0.1.0",
        "@latticejs/http": "^0.1.0",
      },
      devDependencies: {
        "@latticejs/cli": "^0.1.0",
        "@types/node": "^22.9.0",
        tsx: "^4.19.0",
        typescript: "^5.6.3",
      },
    },
    null,
    2,
  )}\n`
}

function tsconfig(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        lib: ["ES2023"],
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        verbatimModuleSyntax: true,
        isolatedModules: true,
        skipLibCheck: true,
        experimentalDecorators: false,
        emitDecoratorMetadata: false,
        outDir: "dist",
        rootDir: "src",
      },
      include: ["src"],
    },
    null,
    2,
  )}\n`
}

function latticeConfig(): string {
  return `import { defineLatticeConfig } from "@latticejs/cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  watch: ["src"],
})
`
}

function mainTs(): string {
  return `import { Application } from "@latticejs/core"
import { AppModule } from "./app.module.js"

const app = await Application.create(AppModule, { name: "app", pretty: true })

await app.listen(Number(process.env.PORT ?? 3000))
`
}

function appModule(template: Template): string {
  if (template === "minimal") {
    return `import { Module } from "@latticejs/core"
import { HttpModule } from "@latticejs/http"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({ port: 3000 }),
  ],
})
export class AppModule {}
`
  }

  if (template === "saas") {
    return `import { createTenant, headerResolver, Module, TenancyModule } from "@latticejs/core"
import { HttpModule } from "@latticejs/http"
import { UsersModule } from "./users/users.module.js"

@Module({
  name: "app",
  imports: [
    TenancyModule.forRoot({
      resolver: headerResolver("x-tenant-id"),
      registry: [createTenant("acme"), createTenant("globex")],
      scopes: { maxTenants: 100, idleTimeoutMs: 300_000 },
    }),
    HttpModule.forRoot({
      port: 3000,
      security: {},
      compression: {},
      requestLogger: {},
    }),
    UsersModule,
  ],
})
export class AppModule {}
`
  }

  return `import { Module } from "@latticejs/core"
import { HttpModule } from "@latticejs/http"
import { UsersModule } from "./users/users.module.js"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      security: {},
      compression: {},
      requestLogger: {},
    }),
    UsersModule,
  ],
})
export class AppModule {}
`
}

function usersDto(): string {
  return `import { dto, email, integer, string, uuid } from "@latticejs/data"

export const CreateUser = dto(
  {
    name: string().min(2),
    email: email(),
    age: integer().min(0).optional(),
  },
  { name: "CreateUser" },
)

export const UserParams = dto({ id: uuid() }, { name: "UserParams" })

export const User = dto({ id: uuid(), name: string(), email: email() }, { name: "User" })
`
}

function usersService(): string {
  return `import { Injectable } from "@latticejs/core"

export interface UserRecord {
  id: string
  name: string
  email: string
}

@Injectable()
export class UsersService {
  readonly #users = new Map<string, UserRecord>()

  findAll(): readonly UserRecord[] {
    return [...this.#users.values()]
  }

  findOne(id: string): UserRecord | undefined {
    return this.#users.get(id)
  }

  create(input: { name: string; email: string }): UserRecord {
    const user = { id: crypto.randomUUID(), ...input }
    this.#users.set(user.id, user)
    return user
  }
}
`
}

function usersController(): string {
  return `import { Contract, type ContractContext, Controller, Get, NotFound, Post } from "@latticejs/http"
import { CreateUser, User, UserParams } from "./users.dto.js"
import { UsersService } from "./users.service.js"

@Controller("/users")
export class UsersController {
  static deps = [UsersService]

  constructor(private readonly users: UsersService) {}

  @Get()
  findAll(): unknown {
    return this.users.findAll()
  }

  @Get("/:id")
  @Contract({ params: UserParams, response: User })
  findOne(ctx: ContractContext<{ params: typeof UserParams }>): unknown {
    const user = this.users.findOne(ctx.request.params.id)
    if (user === undefined) throw new NotFound("User not found")
    return user
  }

  @Post()
  @Contract({ body: CreateUser, response: User })
  create(ctx: ContractContext<{ body: typeof CreateUser }>): unknown {
    return this.users.create(ctx.request.body)
  }
}
`
}

function usersModule(): string {
  return `import { Module } from "@latticejs/core"
import { UsersController } from "./users.controller.js"
import { UsersService } from "./users.service.js"

@Module({
  name: "users",
  providers: [UsersService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
`
}
