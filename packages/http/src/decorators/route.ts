import { LatticeError, LatticeErrorCode, type MetadataCarrier } from "@latticejs/core"
import type { RouteContract } from "../contract/route-contract.js"
import { HttpMethod } from "../http/method.js"
import type { NamedStage } from "../pipeline/stage.js"
import { normalizePath } from "../router/path.js"
import { pushClassStage, routeRecord } from "./metadata.js"

type MethodContext = ClassMethodDecoratorContext & MetadataCarrier
type AnyContext = (ClassMethodDecoratorContext | ClassDecoratorContext) & MetadataCarrier

function route(method: string) {
  return function build(path = "/") {
    return function decorate(_value: unknown, context: MethodContext): void {
      if (context.kind !== "method") {
        throw new LatticeError(
          LatticeErrorCode.MISSING_METADATA,
          `@${method[0]}${method.slice(1).toLowerCase()}() may only decorate a method.`,
          { fix: "Move the decorator onto the handler method." },
        )
      }

      if (context.static) {
        throw new LatticeError(
          LatticeErrorCode.MISSING_METADATA,
          `${String(context.name)} is a static method and cannot be a route handler.`,
          {
            fix: "Make the handler an instance method — routes are bound to a resolved controller instance.",
          },
        )
      }

      const record = routeRecord(context, String(context.name))
      record.method = method
      record.path = normalizePath(path)
    }
  }
}

/** Handles `GET` on a path relative to the controller prefix. */
export const Get = route(HttpMethod.GET)
/** Handles `POST`. Responses default to 201 when the handler returns a value. */
export const Post = route(HttpMethod.POST)
/** Handles `PUT`. */
export const Put = route(HttpMethod.PUT)
/** Handles `PATCH`. */
export const Patch = route(HttpMethod.PATCH)
/** Handles `DELETE`. */
export const Delete = route(HttpMethod.DELETE)
/** Handles `HEAD`. */
export const Head = route(HttpMethod.HEAD)
/** Handles `OPTIONS`. */
export const Options = route(HttpMethod.OPTIONS)

/**
 * Fixes the success status for a handler.
 *
 * @example
 * ```ts
 * @Post("/subscriptions")
 * @HttpCode(202)
 * subscribe(ctx: HttpContext) {}
 * ```
 */
export function HttpCode(status: number) {
  return function decorate(_value: unknown, context: MethodContext): void {
    routeRecord(context, String(context.name)).statusCode = status
  }
}

/**
 * Declares the contracts for a handler.
 *
 * Validation runs before the handler and the contracts appear in the Application Graph, so
 * `lattice routes` and the OpenAPI generator see them.
 *
 * Standard decorators cannot change a method's parameter types, so annotate the context to
 * get the validated shape — the functional API infers it instead, if that matters more than
 * decorators do.
 *
 * @example
 * ```ts
 * @Post("/")
 * @Contract({ body: CreateUser, response: User })
 * create(ctx: ContractContext<{ body: typeof CreateUser }>) {
 *   ctx.request.body.email
 * }
 * ```
 */
export function Contract(contract: RouteContract) {
  return function decorate(_value: unknown, context: MethodContext): void {
    routeRecord(context, String(context.name)).contract = contract
  }
}

/**
 * Attaches pipeline stages.
 *
 * On a class the stages apply to every route it declares; on a method they apply to that
 * route only, and run after the class-level ones.
 *
 * @example
 * ```ts
 * @Controller("/admin")
 * @Use(requireRole("admin"))
 * class AdminController {
 *   @Get("/audit")
 *   @Use(rateLimit({ limit: 10 }))
 *   audit(ctx: HttpContext) {}
 * }
 * ```
 */
export function Use(...stages: readonly NamedStage[]) {
  return function decorate(_value: unknown, context: AnyContext): void {
    if (context.kind === "class") {
      for (const stage of stages) pushClassStage(context, stage)
      return
    }

    routeRecord(context, String((context as ClassMethodDecoratorContext).name)).stages.push(
      ...stages,
    )
  }
}
