import { type Correlation, currentContext } from "@latticejs/core"
import { type Dto, dto, type InferShape, type ShapeOf } from "@latticejs/data"

/** Identity and timing a reconstructor may supply, e.g. when replaying from an outbox. */
export interface EventMeta {
  id?: string
  occurredAt?: string
  correlation?: Correlation
}

/**
 * One occurrence of an event.
 *
 * Fully serializable: the payload has passed its contract, and the correlation of whatever
 * request or job emitted it rides along, so a handler's logs join the producer's.
 */
export interface EventInstance<T = unknown> {
  readonly name: string
  readonly id: string
  readonly occurredAt: string
  readonly payload: T
  readonly correlation: Correlation | undefined
}

/**
 * A declared event: a named contract that doubles as the typed constructor.
 *
 * Payloads are validated at construction — the producer with the bug gets the
 * `ValidationError`, not some consumer three hops away.
 */
export interface EventDefinition<S extends ShapeOf = ShapeOf> {
  (payload: InferShape<S>): EventInstance<InferShape<S>>
  readonly eventName: string
  readonly contract: Dto<S>
  /** Validates and reconstructs an instance, e.g. from an outbox row. */
  from(payload: unknown, meta?: EventMeta): EventInstance<InferShape<S>>
  /** Narrows an instance to this event's payload type. */
  is(instance: EventInstance): instance is EventInstance<InferShape<S>>
}

/**
 * Declares an event.
 *
 * @example
 * ```ts
 * export const UserCreated = event("UserCreated", {
 *   userId: uuid(),
 *   email: email(),
 * })
 *
 * await bus.emit(UserCreated({ userId: user.id, email: user.email }))
 * ```
 */
export function event<const S extends ShapeOf>(
  name: string,
  shape: S,
  options: { description?: string } = {},
): EventDefinition<S> {
  const contract = dto(shape, {
    name,
    ...(options.description === undefined ? {} : { description: options.description }),
  })

  const build = (payload: InferShape<S>, meta?: EventMeta): EventInstance<InferShape<S>> => {
    const ambient = meta?.correlation ?? correlationFromContext()
    return Object.freeze({
      name,
      id: meta?.id ?? `evt_${crypto.randomUUID()}`,
      occurredAt: meta?.occurredAt ?? new Date().toISOString(),
      payload,
      correlation: ambient,
    })
  }

  const definition = ((payload: InferShape<S>) =>
    build(contract.parse(payload) as InferShape<S>)) as EventDefinition<S>

  Object.defineProperty(definition, "name", { value: name })
  Object.assign(definition, {
    eventName: name,
    contract,
    from: (payload: unknown, meta?: EventMeta) =>
      build(contract.parse(payload) as InferShape<S>, meta),
    is: (instance: EventInstance): instance is EventInstance<InferShape<S>> =>
      instance.name === name,
  })

  return definition
}

/**
 * Any event definition, whatever its payload.
 *
 * The callable signature makes `EventDefinition<S>` contravariant in its payload, so a
 * concrete definition is not assignable to `EventDefinition<ShapeOf>`. This alias is the one
 * sanctioned escape hatch, mirroring data's `AnySchema`.
 */
// biome-ignore lint/suspicious/noExplicitAny: the variance above makes any supertype unusable.
export type AnyEventDefinition = EventDefinition<any>

function correlationFromContext(): Correlation | undefined {
  const context = currentContext()
  if (context === undefined) return undefined
  return {
    requestId: context.requestId,
    traceId: context.traceId,
    spanId: context.spanId,
  }
}
