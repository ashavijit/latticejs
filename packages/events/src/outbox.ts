import type { Correlation, Logger } from "@latticejs/core"
import type { Repository, Row, Transaction } from "@latticejs/data"
import type { EventBus } from "./bus.js"
import type { EventInstance } from "./event.js"

/** One event persisted for delivery. */
export interface OutboxRecord extends Row {
  id: string
  eventName: string
  payload: unknown
  occurredAt: string
  correlation: Correlation | null
  deliveredAt: string | null
  attempts: number
}

export interface OutboxOptions {
  /** How often the relay polls, in milliseconds. */
  pollMs?: number
  /** How many undelivered rows one relay pass takes. */
  batch?: number
  logger?: Logger
}

/**
 * The transactional outbox: events that only exist if the business write committed.
 *
 * `publish(event, { transaction })` writes the event as a row *inside* the caller's
 * transaction — a rollback takes the event with it, and a commit makes it durable before
 * anything is delivered. The relay then reads undelivered rows and emits them through the
 * bus, marking each row delivered afterwards.
 *
 * The guarantee, stated honestly: **at-least-once**. A crash between `bus.emit` and
 * `markDelivered` re-delivers that event on the next pass, which is why `attempts` is
 * incremented *before* emitting and why handlers should treat `event.id` as an idempotency
 * key. Exactly-once delivery is not on offer from anyone; exactly-once *effects* are built
 * from this plus idempotent handlers.
 *
 * @example
 * ```ts
 * await db.transaction(async (tx) => {
 *   const user = await users.create(input, tx)
 *   await outbox.publish(UserCreated({ userId: user.id, email: user.email }), { transaction: tx })
 * })
 * ```
 */
export class Outbox {
  readonly #repository: Repository<OutboxRecord>
  readonly #bus: EventBus
  readonly #pollMs: number
  readonly #batch: number
  readonly #logger: Logger | undefined
  #timer: NodeJS.Timeout | undefined
  #relaying = false

  constructor(repository: Repository<OutboxRecord>, bus: EventBus, options: OutboxOptions = {}) {
    this.#repository = repository
    this.#bus = bus
    this.#pollMs = Math.max(10, options.pollMs ?? 250)
    this.#batch = Math.max(1, options.batch ?? 50)
    this.#logger = options.logger
  }

  /**
   * Persists an event inside the caller's transaction.
   *
   * Without a transaction the row is written immediately — still durable-before-delivery,
   * just not atomic with any other write.
   */
  async publish(
    instance: EventInstance,
    options: { transaction?: Transaction } = {},
  ): Promise<void> {
    await this.#repository.create(
      {
        id: instance.id,
        eventName: instance.name,
        payload: instance.payload,
        occurredAt: instance.occurredAt,
        correlation: instance.correlation ?? null,
        deliveredAt: null,
        attempts: 0,
      },
      options.transaction,
    )
  }

  /**
   * Delivers one batch of undelivered events, oldest first.
   *
   * Reconstructs through the registered {@link EventDefinition} when one exists — replays
   * are re-validated — and falls back to the raw stored payload when it does not.
   */
  async relayOnce(): Promise<number> {
    const pending = [...(await this.#repository.findMany({ deliveredAt: null }))]
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
      .slice(0, this.#batch)

    for (const record of pending) {
      await this.#repository.update(record.id, { attempts: record.attempts + 1 })

      const definition = this.#bus.definition(record.eventName)
      const instance: EventInstance =
        definition === undefined
          ? Object.freeze({
              name: record.eventName,
              id: record.id,
              occurredAt: record.occurredAt,
              payload: record.payload,
              correlation: record.correlation ?? undefined,
            })
          : definition.from(record.payload, {
              id: record.id,
              occurredAt: record.occurredAt,
              ...(record.correlation === null ? {} : { correlation: record.correlation }),
            })

      await this.#bus.emit(instance)
      await this.#repository.update(record.id, { deliveredAt: new Date().toISOString() })
    }

    return pending.length
  }

  /** Starts the polling relay. Overlapping passes are skipped, not queued. */
  start(): void {
    if (this.#timer !== undefined) return
    this.#timer = setInterval(() => {
      if (this.#relaying) return
      this.#relaying = true
      void this.relayOnce()
        .catch((error: unknown) => {
          this.#logger?.error("Outbox relay pass failed", {
            error: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(() => {
          this.#relaying = false
        })
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  /** Stops the relay. Rows already persisted are delivered on the next start. */
  stop(): void {
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
  }

  /** Called by the framework during application shutdown. */
  onApplicationShutdown(): void {
    this.stop()
  }
}

/**
 * Publishes after the surrounding transaction commits — the lightweight sibling of the
 * outbox for effects that may be lost on a crash but must never fire on a rollback.
 */
export function publishAfterCommit(
  transaction: Transaction,
  bus: EventBus,
  ...instances: readonly EventInstance[]
): void {
  transaction.onCommit(async () => {
    for (const instance of instances) await bus.emit(instance)
  })
}
