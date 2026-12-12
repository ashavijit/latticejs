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
  /** Maximum buffered events retained before {@link EventBus.start}. Default 10_000. */
  maxBuffer?: number
  /** Maximum dead-letter entries retained. Default 1_000. */
  maxDeadLetters?: number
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
  readonly #inFlight = new Set<Promise<void>>()
  readonly #logger: Logger | undefined
  readonly #fallbackRetry: RetryOptions | undefined
  readonly #maxBuffer: number
  readonly #maxDeadLetters: number
  #started = false
  #stopped = false
  #emitted = 0
  #delivered = 0
  #retried = 0

  constructor(options: EventBusOptions = {}) {
    this.#logger = options.logger
    this.#fallbackRetry = options.retry
    this.#maxBuffer = Math.max(1, Math.floor(options.maxBuffer ?? 10_000))
    this.#maxDeadLetters = Math.max(1, Math.floor(options.maxDeadLetters ?? 1_000))
  }

  /** Makes a definition reconstructable by name, for outbox relays. */
  registerDefinition(definition: AnyEventDefinition): void {
    this.#definitions.set(definition.eventName, definition)
  }

  /** The definition registered under a name, if any. */
  definition(name: string): AnyEventDefinition | undefined {
    return this.#definitions.get(name)
  }

  /** Adds a handler. Its retry policy falls back to the bus default. Returns an unsubscribe handle. */
  subscribe(subscription: Omit<Subscription, "retry"> & { retry?: RetryOptions }): () => void {
    const entry: Subscription = {
      eventName: subscription.eventName,
      handlerName: subscription.handlerName,
      retry: resolveRetry(subscription.retry, this.#fallbackRetry),
      dispatch: subscription.dispatch,
    }
    const list = this.#subscriptions.get(subscription.eventName) ?? []
    list.push(entry)
    this.#subscriptions.set(subscription.eventName, list)

    return () => {
      const current = this.#subscriptions.get(subscription.eventName)
      if (current === undefined) return
      const index = current.indexOf(entry)
      if (index !== -1) current.splice(index, 1)
      if (current.length === 0) this.#subscriptions.delete(subscription.eventName)
    }
  }

  /** Wires are live: flushes anything emitted during bootstrap in FIFO order. */
  async start(): Promise<void> {
    this.#stopped = false
    while (this.#buffer.length > 0 && !this.#stopped) {
      const next = this.#buffer.shift()
      if (next !== undefined) await this.#track(() => this.#fanOut(next))
    }
    if (!this.#stopped) this.#started = true
  }

  /** Stops accepting emissions and waits for in-flight deliveries to settle. */
  async stop(): Promise<void> {
    this.#stopped = true
    this.#started = false
    if (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight])
    }
  }

  /**
   * Delivers an event to every subscriber.
   *
   * Resolves when all of them have settled — handled, or dead-lettered after retries. Never
   * rejects because of a handler: a consumer's bug is the consumer's incident.
   */
  async emit(instance: EventInstance): Promise<void> {
    if (this.#stopped) {
      this.#logger?.warn("Event emitted after bus stopped; dropping", {
        event: instance.name,
        eventId: instance.id,
      })
      return
    }

    this.#emitted += 1

    if (!this.#started) {
      if (this.#buffer.length >= this.#maxBuffer) {
        this.#buffer.shift()
        this.#logger?.warn("EventBus buffer full; dropping oldest buffered event", {
          maxBuffer: this.#maxBuffer,
        })
      }
      this.#buffer.push(instance)
      return
    }

    await this.#track(() => this.#fanOut(instance))
  }

  /** Deliveries that exhausted their retries, oldest first. */
  deadLetters(): readonly DeadLetter[] {
    return [...this.#deadLetters]
  }

  /**
   * Re-delivers every dead letter with a fresh retry budget.
   *
   * Entries whose handler no longer exists are kept parked rather than dropped.
   */
  async replayDeadLetters(): Promise<number> {
    const entries = this.#deadLetters.splice(0)
    let replayed = 0
    let index = 0

    try {
      for (; index < entries.length; index += 1) {
        const entry = entries[index] as DeadLetter
        const subscription = this.#subscriptions
          .get(entry.event.name)
          ?.find((candidate) => candidate.handlerName === entry.handler)

        if (subscription === undefined) {
          this.#pushDeadLetter(entry)
          continue
        }

        replayed += 1
        await this.#track(() => this.#deliver(subscription, entry.event))
      }
    } catch (error) {
      for (let rest = index; rest < entries.length; rest += 1) {
        this.#pushDeadLetter(entries[rest] as DeadLetter)
      }
      throw error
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

  #track(work: () => Promise<void>): Promise<void> {
    const promise = work()
    this.#inFlight.add(promise)
    const tracked = promise.finally(() => {
      this.#inFlight.delete(promise)
    })
    return tracked
  }

  #pushDeadLetter(letter: DeadLetter): void {
    if (this.#deadLetters.length >= this.#maxDeadLetters) {
      this.#deadLetters.shift()
    }
    this.#deadLetters.push(letter)
  }

  async #fanOut(instance: EventInstance): Promise<void> {
    const subscriptions = this.#subscriptions.get(instance.name)
    if (subscriptions === undefined || subscriptions.length === 0) return

    await Promise.all(
      [...subscriptions].map((subscription) => this.#deliver(subscription, instance)),
    )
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
    this.#pushDeadLetter(letter)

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
