import type { EventBus, EventInstance } from "@latticejs/events"

export interface KafkaMessage {
  readonly key?: string | Buffer | null
  readonly value: string | Buffer | null
  readonly headers?: Readonly<Record<string, string | Buffer | undefined>>
}

export interface KafkaTransport {
  connect(): Promise<void>
  disconnect(): Promise<void>
  publish(topic: string, messages: readonly KafkaMessage[]): Promise<void>
  subscribe(
    topic: string,
    groupId: string,
    handler: (
      message: KafkaMessage,
      meta: { topic: string; partition: number; offset: string },
    ) => Promise<void>,
  ): Promise<void>
}

/** Structural subset of `kafkajs`'s `Kafka` instance so callers need no wrapper boilerplate. */
export interface KafkaJsClientLike {
  producer(): {
    connect(): Promise<void>
    disconnect(): Promise<void>
    send(input: {
      topic: string
      messages: {
        key?: string | Buffer | null
        value: string | Buffer | null
        headers?: Record<string, string | Buffer>
      }[]
    }): Promise<unknown>
  }
  consumer(config: { groupId: string }): {
    connect(): Promise<void>
    disconnect(): Promise<void>
    subscribe(input: { topic: string; fromBeginning?: boolean }): Promise<void>
    run(input: {
      eachMessage: (payload: {
        topic: string
        partition: number
        message: {
          key?: Buffer | null
          value?: Buffer | null
          offset: string
          headers?: Record<string, unknown>
        }
      }) => Promise<void>
    }): Promise<void>
  }
}

/** Adapts a `kafkajs` `Kafka` instance to {@link KafkaTransport}. */
export function createKafkaJsTransport(
  kafka: KafkaJsClientLike,
  options: { fromBeginning?: boolean } = {},
): KafkaTransport {
  const producer = kafka.producer()
  const consumers: ReturnType<KafkaJsClientLike["consumer"]>[] = []
  let connected = false

  return {
    async connect() {
      if (connected) return
      await producer.connect()
      connected = true
    },
    async disconnect() {
      while (consumers.length > 0) {
        const consumer = consumers.pop()
        if (consumer !== undefined) await consumer.disconnect()
      }
      if (connected) await producer.disconnect()
      connected = false
    },
    async publish(topic, messages) {
      await producer.send({
        topic,
        messages: messages.map((msg) => ({
          ...(msg.key === undefined ? {} : { key: msg.key }),
          value: msg.value,
          ...(msg.headers === undefined
            ? {}
            : {
                headers: Object.fromEntries(
                  Object.entries(msg.headers).filter(
                    (entry): entry is [string, string | Buffer] => entry[1] !== undefined,
                  ),
                ),
              }),
        })),
      })
    },
    async subscribe(topic, groupId, handler) {
      const consumer = kafka.consumer({ groupId })
      consumers.push(consumer)
      await consumer.connect()
      await consumer.subscribe({ topic, fromBeginning: options.fromBeginning ?? false })
      await consumer.run({
        eachMessage: async ({ topic: t, partition, message }) => {
          const headers: Record<string, string | Buffer | undefined> = {}
          if (message.headers !== undefined) {
            for (const [k, v] of Object.entries(message.headers)) {
              if (typeof v === "string" || Buffer.isBuffer(v)) headers[k] = v
            }
          }
          await handler(
            { key: message.key ?? null, value: message.value ?? null, headers },
            { topic: t, partition, offset: message.offset },
          )
        },
      })
    },
  }
}

export interface KafkaEventBridgeOptions {
  /** Kafka topic carrying events. Defaults to `lattice.events`. */
  topic?: string
  /** Consumer group id. Defaults to `lattice-events`. */
  groupId?: string
  /** Optional partition key extractor (defaults to `event.id`). */
  partitionKey?: (instance: EventInstance) => string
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
 * Fans events across service instances over a Kafka topic using a {@link KafkaTransport}.
 * Preserves local `EventBus` validation, correlation ids, retry, and DLQ handling while
 * using origin stamps to avoid infinite self-consumption when instances share a group or fan out.
 */
export class KafkaEventBridge {
  readonly #bus: EventBus
  readonly #transport: KafkaTransport
  readonly #topic: string
  readonly #groupId: string
  readonly #partitionKey: (instance: EventInstance) => string
  readonly #origin = `ins_${crypto.randomUUID()}`
  #originalEmit: ((instance: EventInstance) => Promise<void>) | undefined

  constructor(bus: EventBus, transport: KafkaTransport, options: KafkaEventBridgeOptions = {}) {
    this.#bus = bus
    this.#transport = transport
    this.#topic = options.topic ?? "lattice.events"
    this.#groupId = options.groupId ?? "lattice-events"
    this.#partitionKey = options.partitionKey ?? ((instance) => instance.id)
  }

  get origin(): string {
    return this.#origin
  }

  async start(): Promise<void> {
    if (this.#originalEmit !== undefined) return
    await this.#transport.connect()

    const bus = this.#bus as EventBus & { emit(instance: EventInstance): Promise<void> }
    const originalEmit = bus.emit.bind(bus)
    this.#originalEmit = originalEmit

    try {
      await this.#transport.subscribe(this.#topic, this.#groupId, async (message) => {
        if (message.value === null) return
        const text = Buffer.isBuffer(message.value) ? message.value.toString("utf8") : message.value
        await this.#deliverRemote(text)
      })
    } catch (error) {
      this.#originalEmit = undefined
      throw error
    }

    bus.emit = async (instance: EventInstance): Promise<void> => {
      await this.#publish(instance)
      await originalEmit(instance)
    }
  }

  async stop(): Promise<void> {
    if (this.#originalEmit !== undefined) {
      ;(this.#bus as { emit: unknown }).emit = this.#originalEmit
      this.#originalEmit = undefined
    }
    await this.#transport.disconnect()
  }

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
      await this.#transport.publish(this.#topic, [
        {
          key: this.#partitionKey(instance),
          value: JSON.stringify(envelope),
          headers: {
            "x-lattice-event": instance.name,
            "x-lattice-origin": this.#origin,
          },
        },
      ])
    } catch {
      // Local delivery still happens; a broker blip degrades to single-instance behaviour.
    }
  }

  async #deliverRemote(raw: string): Promise<void> {
    let envelope: WireEnvelope
    try {
      envelope = JSON.parse(raw) as WireEnvelope
    } catch {
      return
    }
    if (
      typeof envelope !== "object" ||
      envelope === null ||
      envelope.origin === this.#origin ||
      typeof envelope.event?.name !== "string"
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

    await this.#originalEmit?.(instance)
  }
}
