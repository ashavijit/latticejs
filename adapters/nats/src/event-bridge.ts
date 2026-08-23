import type { EventBus, EventInstance } from "@latticejs/events"
import { NatsClient, type NatsClientOptions } from "./client.js"

export interface NatsEventBridgeOptions extends NatsClientOptions {
  /** Subject events travel on. Every instance of the application must use the same one. */
  subject?: string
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
 * Fans events out across application instances over core NATS — the same shape as the Redis
 * bridge, over a different broker: local emits are published to the subject, messages from
 * other instances are re-emitted into the local bus where the normal retry/DLQ machinery
 * applies, and an origin stamp prevents an instance re-processing its own publications.
 *
 * Core NATS is **fire-and-forget**: an instance that is down misses messages. For delivery
 * that survives restarts, relay from the Outbox — or reach for JetStream, which is outside
 * this adapter's scope.
 */
export class NatsEventBridge {
  readonly #bus: EventBus
  readonly #client: NatsClient
  readonly #subject: string
  readonly #origin = `ins_${crypto.randomUUID()}`
  #originalEmit: ((instance: EventInstance) => Promise<void>) | undefined

  constructor(bus: EventBus, options: NatsEventBridgeOptions = {}, client?: NatsClient) {
    this.#bus = bus
    this.#client = client ?? new NatsClient(options)
    this.#subject = options.subject ?? "lattice.events"
  }

  get origin(): string {
    return this.#origin
  }

  async start(): Promise<void> {
    await this.#client.connect()

    await this.#client.subscribe(this.#subject, (payload) => {
      void this.#deliverRemote(payload.toString("utf8"))
    })

    const bus = this.#bus as EventBus & { emit(instance: EventInstance): Promise<void> }
    this.#originalEmit = bus.emit.bind(bus)

    bus.emit = async (instance: EventInstance): Promise<void> => {
      await this.#publish(instance)
      await this.#originalEmit?.(instance)
    }
  }

  async stop(): Promise<void> {
    if (this.#originalEmit !== undefined) {
      ;(this.#bus as { emit: unknown }).emit = this.#originalEmit
      this.#originalEmit = undefined
    }
    await this.#client.close()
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
      await this.#client.publish(this.#subject, JSON.stringify(envelope))
    } catch {
      // Local delivery still happens; a broker blip degrades to single-instance behaviour.
    }
  }

  async #deliverRemote(message: string): Promise<void> {
    let envelope: WireEnvelope
    try {
      envelope = JSON.parse(message) as WireEnvelope
    } catch {
      return
    }

    if (envelope.origin === this.#origin) return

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
