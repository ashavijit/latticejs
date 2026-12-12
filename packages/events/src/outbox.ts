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
  failedAt?: string | null
  lastError?: string | null
}

export interface OutboxOptions {
  /** How often the relay polls, in milliseconds. */
  pollMs?: number
  /** How many undelivered rows one relay pass takes. */
  batch?: number
  /** Maximum delivery attempts before a record is marked failed and skipped. Default 10. */
  maxAttempts?: number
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
  readonly #maxAttempts: number
  readonly #logger: Logger | undefined
  #timer: NodeJS.Timeout | undefined
  #inFlightRelay: Promise<number> | undefined

  constructor(repository: Repository<OutboxRecord>, bus: EventBus, options: OutboxOptions = {}) {
    this.#repository = repository
    this.#bus = bus
    this.#pollMs = Math.max(10, options.pollMs ?? 250)
    this.#batch = Math.max(1, options.batch ?? 50)
    this.#maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 10))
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
        failedAt: null,
        lastError: null,
      },
      options.transaction,
    )
  }

  /**
   * Delivers one batch of undelivered events, oldest first.
   *
   * Reconstructs through the registered {@link EventDefinition} when one exists — replays
   * are re-validated — and falls back to the raw stored payload when it does not.
   * Concurrent calls are skipped rather than overlapping.
   */
  async relayOnce(): Promise<number> {
    if (this.#inFlightRelay !== undefined) return 0

    const pass = this.#runRelayOnce()
    this.#inFlightRelay = pass
    try {
      return await pass
    } finally {
      this.#inFlightRelay = undefined
    }
  }

  async #runRelayOnce(): Promise<number> {
    const pending = [...(await this.#repository.findMany({ deliveredAt: null }))]
      .filter((record) => record.failedAt === undefined || record.failedAt === null)
      .sort(
        (a, b) =>
          toIsoString(a.occurredAt).localeCompare(toIsoString(b.occurredAt)) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, this.#batch)

    let delivered = 0

    for (const record of pending) {
      const nextAttempts = record.attempts + 1
      try {
        await this.#repository.update(record.id, { attempts: nextAttempts })

        const occurredAt = toIsoString(record.occurredAt)
        const definition = this.#bus.definition(record.eventName)
        const instance: EventInstance =
          definition === undefined
            ? Object.freeze({
                name: record.eventName,
                id: record.id,
                occurredAt,
                payload: record.payload,
                correlation: record.correlation ?? undefined,
              })
            : definition.from(record.payload, {
                id: record.id,
                occurredAt,
                ...(record.correlation === null ? {} : { correlation: record.correlation }),
              })

        await this.#bus.emit(instance)
        await this.#repository.update(record.id, {
          deliveredAt: new Date().toISOString(),
          lastError: null,
        })
        delivered += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.#logger?.error("Outbox record delivery failed", {
          id: record.id,
          eventName: record.eventName,
          attempts: nextAttempts,
          error: message,
        })
        await this.#repository.update(record.id, {
          lastError: message,
          ...(nextAttempts >= this.#maxAttempts ? { failedAt: new Date().toISOString() } : {}),
        })
      }
    }

    return delivered
  }

  /** Starts the polling relay. Overlapping passes are skipped, not queued. */
  start(): void {
    if (this.#timer !== undefined) return
    this.#timer = setInterval(() => {
      void this.relayOnce().catch((error: unknown) => {
        this.#logger?.error("Outbox relay pass failed", {
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  /** Stops the relay and waits for any in-flight pass to complete. */
  async stop(): Promise<void> {
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
    if (this.#inFlightRelay !== undefined) {
      await this.#inFlightRelay.catch(() => undefined)
    }
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.stop()
  }
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value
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
