import {
  type Context,
  defineService,
  type MetadataCarrier,
  metadataKey,
  pushMetadata,
  readClassMetadata,
  type ServiceDefinition,
} from "@latticejs/core"
import type { InferShape, ShapeOf } from "@latticejs/data"
import type { AnyEventDefinition, EventDefinition, EventInstance } from "./event.js"
import type { RetryOptions } from "./retry.js"

/** The context an event handler receives — the same shape a request handler gets. */
export type EventHandlerContext = Context

/** One method's registration, as recorded by `@OnEvent`. */
export interface HandlerBinding {
  readonly eventName: string
  readonly method: string
  readonly retry?: RetryOptions | undefined
}

const EVENT_HANDLERS = metadataKey<HandlerBinding>("events.handlers")

type MethodContext = ClassMethodDecoratorContext & MetadataCarrier

/**
 * Marks a provider method as an event handler.
 *
 * The class is an ordinary provider — register it in a module's `providers` and it is
 * discovered from the graph, scoped and injected like anything else. Each delivery runs in a
 * fresh request scope carrying the producer's correlation ids.
 *
 * @example
 * ```ts
 * @Injectable({ deps: [Mailer] })
 * class WelcomeEmails {
 *   constructor(private readonly mailer: Mailer) {}
 *
 *   @OnEvent(UserCreated, { retry: { attempts: 5 } })
 *   async send(event: EventInstance<{ userId: string; email: string }>, ctx: Context) {
 *     await this.mailer.welcome(event.payload.email)
 *   }
 * }
 * ```
 */
export function OnEvent(
  definition: AnyEventDefinition | string,
  options: { retry?: RetryOptions } = {},
) {
  const eventName = typeof definition === "string" ? definition : definition.eventName

  return function decorate(_value: unknown, context: MethodContext): void {
    pushMetadata(context, EVENT_HANDLERS, {
      eventName,
      method: String(context.name),
      retry: options.retry,
    })
  }
}

/** Bindings recorded on a class by `@OnEvent`, if any. */
export function readEventHandlers(target: object): readonly HandlerBinding[] | undefined {
  // pushMetadata stores an array of elements under an element-typed key.
  return readClassMetadata(target, EVENT_HANDLERS) as unknown as
    | readonly HandlerBinding[]
    | undefined
}

const DEFINITION_BINDINGS = new WeakMap<object, readonly HandlerBinding[]>()

export interface HandlerDefinitionOptions<S extends ShapeOf> {
  /** Name used in the graph, dead letters and traces. */
  name: string
  event: EventDefinition<S> | string
  retry?: RetryOptions
  handle(event: EventInstance<InferShape<S>>, context: EventHandlerContext): void | Promise<void>
}

/**
 * Declares an event handler without decorators.
 *
 * Produces the same graph nodes and runtime behaviour as an `@OnEvent` method; the returned
 * definition is registered in a module's `providers` like any service.
 *
 * @example
 * ```ts
 * export const AuditTrail = defineHandler({
 *   name: "AuditTrail",
 *   event: UserCreated,
 *   handle: async (event, ctx) => ctx.logger.info("user created", { id: event.payload.userId }),
 * })
 * ```
 */
export function defineHandler<const S extends ShapeOf>(
  options: HandlerDefinitionOptions<S>,
): ServiceDefinition<{ handle: HandlerDefinitionOptions<S>["handle"] }> {
  const eventName = typeof options.event === "string" ? options.event : options.event.eventName

  const definition = defineService({
    name: options.name,
    factory: () => ({ handle: options.handle }),
  })

  DEFINITION_BINDINGS.set(definition, [{ eventName, method: "handle", retry: options.retry }])

  return definition
}

/** Bindings attached to a `defineHandler` definition, if the token is one. */
export function readDefinitionHandlers(token: unknown): readonly HandlerBinding[] | undefined {
  return typeof token === "object" && token !== null ? DEFINITION_BINDINGS.get(token) : undefined
}
