import type { Logger } from "@latticejs/core"
import type { AnyEventDefinition, EventInstance } from "./event.js"
import { type ResolvedRetry, type RetryOptions, resolveRetry } from "./retry.js"

/** A delivery that exhausted its retries. */
export interface DeadLetter {
  readonly event: EventInstance
  readonly handler: string
  readonly attempts: number
  readonly error: string
  readonly failedAt: string
}

/** One handler's registration with the bus. */
export interface Subscription {
  readonly eventName: string
  readonly handlerName: string
  readonly retry: ResolvedRetry
  dispatch(instance: EventInstance): Promise<void>
}

export interface EventBusOptions {
  logger?: Logger
  /** Fallback retry policy for subscriptions that do not declare their own. */
  retry?: RetryOptions
}

export interface EventBusStats {
  readonly emitted: number
  readonly delivered: number
  readonly retried: number
  readonly deadLettered: number
}

/**
 * In-process, at-least-once event delivery.
 *
 * `emit()` resolves once every subscriber has either handled the event or been moved to the
 * dead-letter queue — a failing handler is retried per its policy and then parked, and never
 * fails the emitter or its sibling handlers. Distributed brokers implement the same
 * subscription contract as adapters.
 *
 * Events emitted before {@link EventBus.start} — from a provider factory, say — are buffered
 * and flushed once handlers are wired, so nothing emitted during bootstrap is lost.
 */
export class EventBus {
  readonly #subscriptions = new Map<string, Subscription[]>()
  readonly #definitions = new Map<string, AnyEventDefinition>()
  readonly #deadLetters: DeadLetter[] = []
  readonly #buffer: EventInstance[] = []
  readonly #logger: Logger | undefined
  readonly #fallbackRetry: RetryOptions | undefined
  #started = false
  #emitted = 0
  #delivered = 0
  #retried = 0

  constructor(options: EventBusOptions = {}) {
    this.#logger = options.logger
    this.#fallbackRetry = options.retry
  }

  /** Makes a definition reconstructable by name, for outbox relays. */
  registerDefinition(definition: AnyEventDefinition): void {
    this.#definitions.set(definition.eventName, definition)
  }

  /** The definition registered under a name, if any. */
  definition(name: string): AnyEventDefinition | undefined {
    return this.#definitions.get(name)
  }

  /** Adds a handler. Its retry policy falls back to the bus default. */
  subscribe(subscription: Omit<Subscription, "retry"> & { retry?: RetryOptions }): void {
    const list = this.#subscriptions.get(subscription.eventName) ?? []
    list.push({
      eventName: subscription.eventName,
      handlerName: subscription.handlerName,
      retry: resolveRetry(subscription.retry, this.#fallbackRetry),
      dispatch: subscription.dispatch,
    })
    this.#subscriptions.set(subscription.eventName, list)
  }

  /** Wires are live: flushes anything emitted during bootstrap. */
  async start(): Promise<void> {
    this.#started = true
    const buffered = this.#buffer.splice(0)
    for (const instance of buffered) await this.#fanOut(instance)
  }

  /** Stops accepting emissions into the buffer path. In-memory, nothing else to close. */
  stop(): void {
    this.#started = false
  }

  /**
   * Delivers an event to every subscriber.
   *
   * Resolves when all of them have settled — handled, or dead-lettered after retries. Never
   * rejects because of a handler: a consumer's bug is the consumer's incident.
   */
  async emit(instance: EventInstance): Promise<void> {
    this.#emitted += 1

    if (!this.#started) {
      this.#buffer.push(instance)
      return
    }

    await this.#fanOut(instance)
  }

  /** Deliveries that exhausted their retries, oldest first. */
  deadLetters(): readonly DeadLetter[] {
    return this.#deadLetters
  }

  /**
   * Re-delivers every dead letter with a fresh retry budget.
   *
   * Entries whose handler no longer exists are kept parked rather than dropped.
   */
  async replayDeadLetters(): Promise<number> {
    const entries = this.#deadLetters.splice(0)
    let replayed = 0

    for (const entry of entries) {
      const subscription = this.#subscriptions
        .get(entry.event.name)
        ?.find((candidate) => candidate.handlerName === entry.handler)

      if (subscription === undefined) {
        this.#deadLetters.push(entry)
        continue
      }

      replayed += 1
      await this.#deliver(subscription, entry.event)
    }

    return replayed
  }

  stats(): EventBusStats {
    return {
      emitted: this.#emitted,
      delivered: this.#delivered,
      retried: this.#retried,
      deadLettered: this.#deadLetters.length,
    }
  }

  async #fanOut(instance: EventInstance): Promise<void> {
    const subscriptions = this.#subscriptions.get(instance.name)
    if (subscriptions === undefined || subscriptions.length === 0) return

    await Promise.all(subscriptions.map((subscription) => this.#deliver(subscription, instance)))
  }

  async #deliver(subscription: Subscription, instance: EventInstance): Promise<void> {
    let lastError: unknown

    for (let attempt = 1; attempt <= subscription.retry.attempts; attempt += 1) {
      try {
        await subscription.dispatch(instance)
        this.#delivered += 1
        return
      } catch (error) {
        lastError = error
        if (attempt < subscription.retry.attempts) {
          this.#retried += 1
          await sleep(subscription.retry.delayMs(attempt))
        }
      }
    }

    const letter: DeadLetter = {
      event: instance,
      handler: subscription.handlerName,
      attempts: subscription.retry.attempts,
      error: lastError instanceof Error ? lastError.message : String(lastError),
      failedAt: new Date().toISOString(),
    }
    this.#deadLetters.push(letter)

    this.#logger?.error("Event handler dead-lettered", {
      event: instance.name,
      eventId: instance.id,
      handler: subscription.handlerName,
      attempts: subscription.retry.attempts,
      error: letter.error,
    })
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}
