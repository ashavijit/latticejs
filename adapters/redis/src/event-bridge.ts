import type { EventBus, EventInstance } from "@latticejs/events"
import { RedisClient, type RedisClientOptions } from "./client.js"

export interface RedisEventBridgeOptions extends RedisClientOptions {
  /** Pub/sub channel. Every instance of the application must use the same one. */
  channel?: string
}

interface WireEnvelope {
  origin: string
  event: {
    name: string
    id: string
    occurredAt: string
    payload: unknown
    correlation?: EventInstance["correlation"]
  }
}

/**
 * Fans events out across application instances over Redis pub/sub.
 *
 * Local emits are re-published to the channel; messages from *other* instances are re-emitted
 * into the local bus, where the normal retry/DLQ machinery applies. Each envelope carries an
 * origin id, so an instance never re-processes its own publications — without that guard the
 * bridge is an event storm generator.
 *
 * Semantics, stated honestly: Redis pub/sub is **fire-and-forget** — an instance that is down
 * misses messages. For delivery that survives restarts, put the {@link Outbox} in front and
 * let each instance relay from durable storage instead.
 *
 * @example
 * ```ts
 * const bridge = new RedisEventBridge(bus, { url: process.env.REDIS_URL })
 * await bridge.start()
 * ```
 */
export class RedisEventBridge {
  readonly #bus: EventBus
  readonly #client: RedisClient
  readonly #ownsClient: boolean
  readonly #channel: string
  readonly #origin = `ins_${crypto.randomUUID()}`
  #originalEmit: ((instance: EventInstance) => Promise<void>) | undefined
  #listener: ((message: string) => void) | undefined

  constructor(bus: EventBus, options: RedisEventBridgeOptions = {}, client?: RedisClient) {
    this.#bus = bus
    this.#client = client ?? new RedisClient(options)
    this.#ownsClient = client === undefined
    this.#channel = options.channel ?? "lattice:events"
  }

  /** This instance's identity on the channel. */
  get origin(): string {
    return this.#origin
  }

  /** Starts publishing local emits and delivering remote ones. */
  async start(): Promise<void> {
    if (this.#originalEmit !== undefined) return

    await this.#client.connect()

    const bus = this.#bus as EventBus & { emit(instance: EventInstance): Promise<void> }
    const originalEmit = bus.emit.bind(bus)
    this.#originalEmit = originalEmit

    const listener = (message: string) => {
      void this.#deliverRemote(message).catch(() => undefined)
    }
    this.#listener = listener

    try {
      await this.#client.subscribe(this.#channel, listener)
    } catch (error) {
      this.#originalEmit = undefined
      this.#listener = undefined
      throw error
    }

    bus.emit = async (instance: EventInstance): Promise<void> => {
      await this.#publish(instance)
      await originalEmit(instance)
    }
  }

  /** Restores the bus and closes the connections. */
  async stop(): Promise<void> {
    if (this.#listener !== undefined) {
      const listener = this.#listener
      this.#listener = undefined
      await this.#client.unsubscribe(this.#channel, listener).catch(() => undefined)
    }
    if (this.#originalEmit !== undefined) {
      ;(this.#bus as { emit: unknown }).emit = this.#originalEmit
      this.#originalEmit = undefined
    }
    if (this.#ownsClient) {
      await this.#client.close()
    }
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.stop()
  }

  async #publish(instance: EventInstance): Promise<void> {
    const envelope: WireEnvelope = {
      origin: this.#origin,
      event: {
        name: instance.name,
        id: instance.id,
        occurredAt: instance.occurredAt,
        payload: instance.payload,
        ...(instance.correlation === undefined ? {} : { correlation: instance.correlation }),
      },
    }

    try {
      await this.#client.command("PUBLISH", this.#channel, JSON.stringify(envelope))
    } catch {
      // Local delivery still happens; a Redis blip degrades to single-instance behaviour.
    }
  }

  async #deliverRemote(message: string): Promise<void> {
    let envelope: WireEnvelope
    try {
      envelope = JSON.parse(message) as WireEnvelope
    } catch {
      return
    }

    if (
      typeof envelope !== "object" ||
      envelope === null ||
      envelope.origin === this.#origin ||
      typeof envelope.event !== "object" ||
      envelope.event === null ||
      typeof envelope.event.name !== "string"
    ) {
      return
    }

    const definition = this.#bus.definition(envelope.event.name)
    const instance: EventInstance =
      definition === undefined
        ? Object.freeze({
            name: envelope.event.name,
            id: envelope.event.id,
            occurredAt: envelope.event.occurredAt,
            payload: envelope.event.payload,
            correlation: envelope.event.correlation,
          })
        : definition.from(envelope.event.payload, {
            id: envelope.event.id,
            occurredAt: envelope.event.occurredAt,
            ...(envelope.event.correlation === undefined
              ? {}
              : { correlation: envelope.event.correlation }),
          })

    // Straight to local delivery — NOT through the patched emit, which would re-publish.
    await this.#originalEmit?.(instance)
  }
}
