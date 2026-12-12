/** A file a schematic produces. */
export interface GeneratedFile {
  readonly path: string
  readonly contents: string
}

/** Turns `user-profile` or `UserProfile` into `UserProfile`. */
export function toPascalCase(name: string): string {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("")
}

/** Turns `UserProfile` into `user-profile`. */
export function toKebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .toLowerCase()
    .replace(/^-|-$/g, "")
}

/** Turns `UserProfile` into `userProfile`. */
export function toCamelCase(name: string): string {
  const pascal = toPascalCase(name)
  return pascal.charAt(0).toLowerCase() + pascal.slice(1)
}

export type SchematicKind =
  | "module"
  | "service"
  | "controller"
  | "dto"
  | "resource"
  | "plugin"
  | "middleware"

/** Every schematic `lattice generate` knows how to produce. */
export const SCHEMATICS: readonly SchematicKind[] = [
  "module",
  "service",
  "controller",
  "dto",
  "resource",
  "plugin",
  "middleware",
]

/**
 * Produces the files for a schematic.
 *
 * Generated code follows the same conventions the framework documents — `static deps`
 * rather than a parameter decorator, contracts on every write route, kebab-case files — so
 * what a newcomer scaffolds is what a reviewer expects to read.
 */
export function renderSchematic(
  kind: SchematicKind,
  name: string,
  sourceDir: string,
): readonly GeneratedFile[] {
  const segments = name
    .split(/[/\\]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "")
  const leaf = segments[segments.length - 1]
  if (leaf === undefined) {
    throw new Error(`Invalid schematic name "${name}": name cannot be empty.`)
  }

  const pascal = toPascalCase(leaf)
  const kebab = toKebabCase(leaf)
  const camel = toCamelCase(leaf)

  if (kebab === "" || pascal === "" || /^[0-9]/.test(pascal)) {
    throw new Error(
      `Invalid schematic name "${name}": must contain letters and cannot start with a digit.`,
    )
  }

  const parentSegments = segments
    .slice(0, -1)
    .map(toKebabCase)
    .filter((segment) => segment !== "")
  const dir = [sourceDir, ...parentSegments, kebab].join("/")

  switch (kind) {
    case "service":
      return [{ path: `${dir}/${kebab}.service.ts`, contents: service(pascal) }]

    case "controller":
      return [{ path: `${dir}/${kebab}.controller.ts`, contents: controller(pascal, kebab) }]

    case "dto":
      return [{ path: `${dir}/${kebab}.dto.ts`, contents: dto(pascal) }]

    case "module":
      return [{ path: `${dir}/${kebab}.module.ts`, contents: moduleOnly(pascal, kebab) }]

    case "plugin":
      return [{ path: `${dir}/${kebab}.plugin.ts`, contents: plugin(pascal, camel, kebab) }]

    case "middleware":
      return [{ path: `${dir}/${kebab}.middleware.ts`, contents: middleware(camel) }]

    case "resource":
      return [
        { path: `${dir}/${kebab}.dto.ts`, contents: dto(pascal) },
        { path: `${dir}/${kebab}.service.ts`, contents: service(pascal) },
        { path: `${dir}/${kebab}.controller.ts`, contents: controller(pascal, kebab) },
        { path: `${dir}/${kebab}.module.ts`, contents: resourceModule(pascal, kebab) },
      ]
  }
}

function service(pascal: string): string {
  return `import { Injectable } from "@latticejs/core"

@Injectable()
export class ${pascal}Service {
  findAll(): readonly unknown[] {
    return []
  }

  findOne(id: string): unknown {
    return { id }
  }
}
`
}

function controller(pascal: string, kebab: string): string {
  return `import { Controller, Get, Post, Contract, type ContractContext } from "@latticejs/http"
import { Create${pascal}, ${pascal}Params, ${pascal}Response } from "./${kebab}.dto.js"
import { ${pascal}Service } from "./${kebab}.service.js"

@Controller("/${kebab}")
export class ${pascal}Controller {
  static deps = [${pascal}Service]

  constructor(private readonly ${kebab.replace(/-/g, "")}: ${pascal}Service) {}

  @Get()
  findAll(): unknown {
    return this.${kebab.replace(/-/g, "")}.findAll()
  }

  @Get("/:id")
  @Contract({ params: ${pascal}Params, response: ${pascal}Response })
  findOne(ctx: ContractContext<{ params: typeof ${pascal}Params }>): unknown {
    return this.${kebab.replace(/-/g, "")}.findOne(ctx.request.params.id)
  }

  @Post()
  @Contract({ body: Create${pascal}, response: ${pascal}Response })
  create(ctx: ContractContext<{ body: typeof Create${pascal} }>): unknown {
    return { id: crypto.randomUUID(), ...ctx.request.body }
  }
}
`
}

function dto(pascal: string): string {
  return `import { dto, string, uuid } from "@latticejs/data"

export const Create${pascal} = dto(
  {
    name: string().min(1),
  },
  { name: "Create${pascal}" },
)

export const ${pascal}Params = dto({ id: uuid() }, { name: "${pascal}Params" })

export const ${pascal}Response = dto(
  {
    id: uuid(),
    name: string(),
  },
  { name: "${pascal}" },
)
`
}

function moduleOnly(pascal: string, kebab: string): string {
  return `import { Module } from "@latticejs/core"

@Module({
  name: "${kebab}",
  providers: [],
  controllers: [],
  exports: [],
})
export class ${pascal}Module {}
`
}

function resourceModule(pascal: string, kebab: string): string {
  return `import { Module } from "@latticejs/core"
import { ${pascal}Controller } from "./${kebab}.controller.js"
import { ${pascal}Service } from "./${kebab}.service.js"

@Module({
  name: "${kebab}",
  providers: [${pascal}Service],
  controllers: [${pascal}Controller],
  exports: [${pascal}Service],
})
export class ${pascal}Module {}
`
}

function plugin(pascal: string, camel: string, kebab: string): string {
  return `import { definePlugin, type Plugin } from "@latticejs/core"

export interface ${pascal}Options {
  enabled?: boolean
}

/** Contributes ${kebab} to the application. */
export function ${camel}(options: ${pascal}Options = {}): Plugin {
  return definePlugin({
    name: "${kebab}",

    setup({ logger }) {
      logger.debug("${kebab} setup", { enabled: options.enabled ?? true })
    },

    start({ addLifecycleListener }) {
      addLifecycleListener("${kebab}", {
        onApplicationBootstrap: () => undefined,
        onApplicationShutdown: () => undefined,
      })
    },
  })
}
`
}

function middleware(camel: string): string {
  return `import { named, type NamedStage } from "@latticejs/http"

/** Runs on every request this stage is attached to. */
export function ${camel}(): NamedStage {
  return named("${camel}", async (context, next) => {
    context.logger.debug("${camel}", { path: context.request.path })
    return next()
  })
}
`
}
