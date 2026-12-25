import type { EventBus, EventInstance } from "@latticejs/events"
import { NatsClient, type NatsClientOptions } from "./client.js"

export interface JetStreamStreamConfig {
  readonly name: string
  readonly subjects: readonly string[]
  readonly retention?: "limits" | "interest" | "workqueue"
  readonly maxMsgs?: number
}

export interface JetStreamConsumerConfig {
  readonly stream: string
  readonly durable: string
  readonly filterSubject?: string
  readonly deliverPolicy?: "all" | "last" | "new"
  readonly ackWaitNs?: number
}

export interface JetStreamPubAck {
  readonly stream: string
  readonly seq: number
  readonly duplicate?: boolean
}

export interface JetStreamMessage {
  readonly subject: string
  readonly payload: Buffer
  readonly replyTo: string | undefined
  ack(): Promise<void>
  nak(): Promise<void>
  term(): Promise<void>
}

/**
 * Minimal JetStream control-plane and pull-consumer client layered over {@link NatsClient}'s
 * request/reply protocol (`$JS.API.*` and `$JS.ACK.*` subjects).
 */
export class JetStreamClient {
  readonly #client: NatsClient
  readonly #ownsClient: boolean

  constructor(options: NatsClientOptions = {}, client?: NatsClient) {
    this.#client = client ?? new NatsClient(options)
    this.#ownsClient = client === undefined
  }

  get nats(): NatsClient {
    return this.#client
  }

  async connect(): Promise<void> {
    await this.#client.connect()
  }

  async close(): Promise<void> {
    if (this.#ownsClient) await this.#client.close()
  }

  /** Creates or updates a JetStream stream via `$JS.API.STREAM.CREATE.<name>`. */
  async ensureStream(config: JetStreamStreamConfig): Promise<void> {
    const response = await this.#client.request(
      `$JS.API.STREAM.CREATE.${config.name}`,
      JSON.stringify({
        name: config.name,
        subjects: config.subjects,
        retention: config.retention ?? "limits",
        ...(config.maxMsgs === undefined ? {} : { max_msgs: config.maxMsgs }),
      }),
    )
    assertNoJsError(response.payload)
  }

  /** Creates or updates a durable pull consumer via `$JS.API.CONSUMER.DURABLE.CREATE`. */
  async ensureConsumer(config: JetStreamConsumerConfig): Promise<void> {
    const subject = `$JS.API.CONSUMER.DURABLE.CREATE.${config.stream}.${config.durable}`
    const response = await this.#client.request(
      subject,
      JSON.stringify({
        stream_name: config.stream,
        config: {
          durable_name: config.durable,
          ack_policy: "explicit",
          deliver_policy: config.deliverPolicy ?? "all",
          ...(config.filterSubject === undefined ? {} : { filter_subject: config.filterSubject }),
          ...(config.ackWaitNs === undefined ? {} : { ack_wait: config.ackWaitNs }),
        },
      }),
    )
    assertNoJsError(response.payload)
  }

  /** Publishes a message to a JetStream-backed subject and awaits the server's PubAck. */
  async publish(subject: string, payload: Buffer | string): Promise<JetStreamPubAck> {
    const response = await this.#client.request(subject, payload)
    const parsed = JSON.parse(response.payload.toString("utf8")) as JetStreamPubAck & {
      error?: { description?: string }
    }
    if (parsed.error !== undefined) {
      throw new Error(`JetStream publish error: ${parsed.error.description ?? "unknown"}`)
    }
    return parsed
  }

  /** Pulls up to `batch` messages from a durable consumer with explicit ack/nak handles. */
  async pull(
    stream: string,
    durable: string,
    options: { batch?: number; expiresMs?: number } = {},
  ): Promise<readonly JetStreamMessage[]> {
    const batch = options.batch ?? 1
    const expiresMs = options.expiresMs ?? 500
    const inbox = `_INBOX.js.${crypto.randomUUID().replace(/-/g, "")}`
    const messages: JetStreamMessage[] = []
    let settleEarly: (() => void) | undefined

    const sid = await this.#client.subscribe(inbox, (payload, subject, replyTo) => {
      if (payload.byteLength === 0) return
      messages.push({
        subject,
        payload,
        replyTo,
        ack: () => this.#ackReply(replyTo, "+ACK"),
        nak: () => this.#ackReply(replyTo, "-NAK"),
        term: () => this.#ackReply(replyTo, "+TERM"),
      })
      if (messages.length >= batch) settleEarly?.()
    })

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, expiresMs)
        timer.unref?.()
        settleEarly = () => {
          clearTimeout(timer)
          resolve()
        }
        void this.#client
          .publish(
            `$JS.API.CONSUMER.MSG.NEXT.${stream}.${durable}`,
            JSON.stringify({
              batch,
              expires: expiresMs * 1_000_000,
              no_wait: true,
            }),
            inbox,
          )
          .catch((error: unknown) => {
            clearTimeout(timer)
            reject(error instanceof Error ? error : new Error(String(error)))
          })
      })
    } finally {
      await this.#client.unsubscribe(sid).catch(() => undefined)
    }

    return messages
  }

  async #ackReply(replyTo: string | undefined, token: "+ACK" | "-NAK" | "+TERM"): Promise<void> {
    if (replyTo === undefined) return
    await this.#client.publish(replyTo, token)
  }
}

export interface JetStreamEventBridgeOptions extends NatsClientOptions {
  /** JetStream stream name. Defaults to `LATTICE_EVENTS`. */
  stream?: string
  /** Subject events are published to. Defaults to `lattice.js.events`. */
  subject?: string
  /** Durable consumer name for this service/group. Defaults to `lattice-worker`. */
  durable?: string
  /** Poll interval in milliseconds for pulling batches. Defaults to 25ms. */
  pollMs?: number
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
 * Durable cross-instance event bridge backed by NATS JetStream streams and explicit
 * message acknowledgements. Offline consumers catch up from the stream upon restart.
 */
export class JetStreamEventBridge {
  readonly #bus: EventBus
  readonly #js: JetStreamClient
  readonly #ownsJs: boolean
  readonly #stream: string
  readonly #subject: string
  readonly #durable: string
  readonly #pollMs: number
  readonly #origin = `ins_${crypto.randomUUID()}`
  #originalEmit: ((instance: EventInstance) => Promise<void>) | undefined
  #timer: NodeJS.Timeout | undefined
  #running = false
  #polling = false

  constructor(bus: EventBus, options: JetStreamEventBridgeOptions = {}, client?: JetStreamClient) {
    this.#bus = bus
    this.#js = client ?? new JetStreamClient(options)
    this.#ownsJs = client === undefined
    this.#stream = options.stream ?? "LATTICE_EVENTS"
    this.#subject = options.subject ?? "lattice.js.events"
    this.#durable = options.durable ?? "lattice-worker"
    this.#pollMs = options.pollMs ?? 25
  }

  get origin(): string {
    return this.#origin
  }

  async start(): Promise<void> {
    if (this.#running) return
    await this.#js.connect()
    await this.#js.ensureStream({ name: this.#stream, subjects: [this.#subject] })
    await this.#js.ensureConsumer({
      stream: this.#stream,
      durable: this.#durable,
      filterSubject: this.#subject,
    })

    const bus = this.#bus as EventBus & { emit(instance: EventInstance): Promise<void> }
    const originalEmit = bus.emit.bind(bus)
    this.#originalEmit = originalEmit
    this.#running = true

    bus.emit = async (instance: EventInstance): Promise<void> => {
      await this.#publish(instance)
      await originalEmit(instance)
    }

    this.#timer = setInterval(() => {
      void this.pollOnce()
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  async pollOnce(): Promise<number> {
    if (!this.#running || this.#polling) return 0
    this.#polling = true
    try {
      const batch = await this.#js.pull(this.#stream, this.#durable, { batch: 10, expiresMs: 25 })
      let processed = 0
      for (const message of batch) {
        try {
          await this.#deliverRemote(message.payload.toString("utf8"))
          await message.ack()
          processed += 1
        } catch {
          await message.nak()
        }
      }
      return processed
    } finally {
      this.#polling = false
    }
  }

  async stop(): Promise<void> {
    this.#running = false
    if (this.#timer !== undefined) {
      clearInterval(this.#timer)
      this.#timer = undefined
    }
    if (this.#originalEmit !== undefined) {
      ;(this.#bus as { emit: unknown }).emit = this.#originalEmit
      this.#originalEmit = undefined
    }
    if (this.#ownsJs) await this.#js.close()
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
    await this.#js.publish(this.#subject, JSON.stringify(envelope))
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

function assertNoJsError(payload: Buffer): void {
  const parsed = JSON.parse(payload.toString("utf8")) as {
    error?: { code?: number; description?: string }
  }
  if (parsed.error !== undefined) {
    throw new Error(
      `JetStream API error (${parsed.error.code ?? "unknown"}): ${parsed.error.description ?? "unknown"}`,
    )
  }
}
