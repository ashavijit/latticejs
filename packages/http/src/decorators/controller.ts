import {
  type Constructor,
  Injectable,
  type InjectableOptions,
  type MetadataCarrier,
} from "latticejs-core"
import { normalizePath } from "../router/path.js"
import { readClassStages, readController, readRoutes, registerController } from "./metadata.js"

export interface ControllerOptions extends InjectableOptions {}

type ClassContext = ClassDecoratorContext & MetadataCarrier

/**
 * Marks a class as a request handler and fixes its path prefix.
 *
 * A controller is an ordinary provider — it is registered, resolved and scoped exactly like
 * any service — so it may declare dependencies the same way.
 *
 * @example
 * ```ts
 * @Controller("/users")
 * class UserController {
 *   static deps = [UserService]
 *
 *   constructor(private readonly users: UserService) {}
 *
 *   @Get("/:id")
 *   findOne(ctx: HttpContext) {
 *     return this.users.find(ctx.request.params.id)
 *   }
 * }
 * ```
 */
export function Controller(
  prefix = "/",
  options: ControllerOptions = {},
): (value: Constructor, context: ClassContext) => void {
  const injectable = Injectable(options)

  return function decorate(value: Constructor, context: ClassContext): void {
    injectable(value, context as ClassDecoratorContext)

    registerController(value, {
      prefix: normalizePath(prefix),
      routes: readRoutes(context).map((route) => ({ ...route, stages: [...route.stages] })),
      stages: readClassStages(context),
    })
  }
}

/** Reports whether a class was decorated with `@Controller`. */
export function isController(target: object): boolean {
  return readController(target) !== undefined
}

/** Joins a controller prefix and a route path into the pattern the router registers. */
export function joinPath(prefix: string, path: string): string {
  if (prefix === "/") return normalizePath(path)
  if (path === "/" || path === "") return normalizePath(prefix)
  const sep = path.startsWith("/") ? "" : "/"
  return normalizePath(`${prefix}${sep}${path}`)
}
