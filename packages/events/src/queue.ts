import { type Dto, dto, type InferShape, type ShapeOf } from "@latticejs/data"

/**
 * A named background-job queue with an optional payload contract.
 *
 * Purely declarative — enqueueing and processing happen through the {@link JobQueue}
 * engine, which validates payloads against the contract at enqueue time so a malformed job
 * blames its producer, exactly as events do.
 */
export interface QueueDefinition<S extends ShapeOf = ShapeOf> {
  readonly queueName: string
  readonly contract: Dto<S> | undefined
}

/** The variance-erased alias for heterogeneous queue lists. */
// biome-ignore lint/suspicious/noExplicitAny: contravariant input position requires any here.
export type AnyQueueDefinition = QueueDefinition<any>

/** The payload type a queue accepts. */
export type QueuePayload<Q> = Q extends QueueDefinition<infer S> ? InferShape<S> : never

/**
 * Declares a queue.
 *
 * @example
 * ```ts
 * const SendEmail = defineQueue("send-email", { to: string(), subject: string() })
 * await jobs.enqueue(SendEmail, { to: "a@example.com", subject: "Welcome" })
 * ```
 */
export function defineQueue<const S extends ShapeOf>(name: string, shape?: S): QueueDefinition<S> {
  if (name.length === 0) {
    throw new Error("defineQueue() requires a non-empty name.")
  }

  return Object.freeze({
    queueName: name,
    contract: shape === undefined ? undefined : dto(shape, { name: `queue:${name}` }),
  }) as QueueDefinition<S>
}
