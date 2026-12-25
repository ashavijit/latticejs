import type { EventBus, EventInstance } from "@latticejs/events"

export interface SqsReceivedMessage {
  readonly messageId: string
  readonly receiptHandle: string
  readonly body: string
  readonly attributes?: Readonly<Record<string, string>>
}

export interface SqsSendInput {
  readonly queueUrl: string
  readonly body: string
  readonly messageGroupId?: string
  readonly messageDeduplicationId?: string
  readonly delaySeconds?: number
}

export interface SqsReceiveInput {
  readonly queueUrl: string
  readonly maxNumberOfMessages?: number
  readonly waitTimeSeconds?: number
  readonly visibilityTimeout?: number
}

/**
 * Minimal SQS client contract — implemented out of the box by {@link HttpSqsClient}
 * (for LocalStack, ElasticMQ, or custom endpoints) and trivially satisfied by an
 * `@aws-sdk/client-sqs` wrapper.
 */
export interface SqsClient {
  sendMessage(input: SqsSendInput): Promise<{ messageId: string }>
  receiveMessages(input: SqsReceiveInput): Promise<readonly SqsReceivedMessage[]>
  deleteMessage(queueUrl: string, receiptHandle: string): Promise<void>
  changeMessageVisibility?(
    queueUrl: string,
    receiptHandle: string,
    visibilityTimeout: number,
  ): Promise<void>
}

export interface HttpSqsClientOptions {
  /** Base endpoint URL (e.g. `http://127.0.0.1:4566` for LocalStack). */
  endpoint: string
  /** Optional static headers (e.g. Authorization) merged into every request. */
  headers?: Readonly<Record<string, string>>
}

/**
 * Lightweight SQS JSON-protocol HTTP client (`AmazonSQS.*` `application/x-amz-json-1.0`)
 * with zero AWS SDK dependencies. Ideal for LocalStack, ElasticMQ, and proxy endpoints.
 */
export class HttpSqsClient implements SqsClient {
  readonly #endpoint: string
  readonly #headers: Readonly<Record<string, string>>

  constructor(options: HttpSqsClientOptions) {
    this.#endpoint = options.endpoint.replace(/\/$/, "")
    this.#headers = options.headers ?? {}
  }

  async sendMessage(input: SqsSendInput): Promise<{ messageId: string }> {
    const res = await this.#call<{ MessageId?: string }>("AmazonSQS.SendMessage", {
      QueueUrl: input.queueUrl,
      MessageBody: input.body,
      ...(input.messageGroupId === undefined ? {} : { MessageGroupId: input.messageGroupId }),
      ...(input.messageDeduplicationId === undefined
        ? {}
        : { MessageDeduplicationId: input.messageDeduplicationId }),
      ...(input.delaySeconds === undefined ? {} : { DelaySeconds: input.delaySeconds }),
    })
    return { messageId: res.MessageId ?? "" }
  }

  async receiveMessages(input: SqsReceiveInput): Promise<readonly SqsReceivedMessage[]> {
    const res = await this.#call<{
      Messages?: {
        MessageId?: string
        ReceiptHandle?: string
        Body?: string
        Attributes?: Record<string, string>
      }[]
    }>("AmazonSQS.ReceiveMessage", {
      QueueUrl: input.queueUrl,
      MaxNumberOfMessages: input.maxNumberOfMessages ?? 10,
      WaitTimeSeconds: input.waitTimeSeconds ?? 0,
      ...(input.visibilityTimeout === undefined
        ? {}
        : { VisibilityTimeout: input.visibilityTimeout }),
    })

    return (res.Messages ?? []).map((msg) => ({
      messageId: msg.MessageId ?? "",
      receiptHandle: msg.ReceiptHandle ?? "",
      body: msg.Body ?? "",
      ...(msg.Attributes === undefined ? {} : { attributes: msg.Attributes }),
    }))
  }

  async deleteMessage(queueUrl: string, receiptHandle: string): Promise<void> {
    await this.#call("AmazonSQS.DeleteMessage", {
      QueueUrl: queueUrl,
      ReceiptHandle: receiptHandle,
    })
  }

  async changeMessageVisibility(
    queueUrl: string,
    receiptHandle: string,
    visibilityTimeout: number,
  ): Promise<void> {
    await this.#call("AmazonSQS.ChangeMessageVisibility", {
      QueueUrl: queueUrl,
      ReceiptHandle: receiptHandle,
      VisibilityTimeout: visibilityTimeout,
    })
  }

  async #call<T>(target: string, body: Record<string, unknown>): Promise<T> {
    const response = await fetch(this.#endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-amz-json-1.0",
        "x-amz-target": target,
        ...this.#headers,
      },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error(`SQS ${target} failed with HTTP ${response.status}: ${await response.text()}`)
    }
    const text = await response.text()
    return (text === "" ? {} : JSON.parse(text)) as T
  }
}

export interface SqsEventBridgeOptions {
  /** Queue URL to publish to and/or poll from. */
  queueUrl: string
  /** Optional separate queue URL for consuming (e.g. SNS->SQS fan-out). Defaults to `queueUrl`. */
  consumeQueueUrl?: string
  /** Poll interval in milliseconds when the previous receive returns. Defaults to 25ms. */
  pollMs?: number
  /** WaitTimeSeconds passed to SQS ReceiveMessage. Defaults to 0 for local/test responsiveness. */
  waitTimeSeconds?: number
  /** Enable FIFO attributes (`MessageGroupId` + `MessageDeduplicationId`). */
  fifo?: boolean
  /** Custom FIFO message group id resolver (defaults to event name). */
  messageGroupId?: (instance: EventInstance) => string
  /** Visibility timeout in seconds applied when a handler fails so the broker redelivers. */
  retryVisibilitySeconds?: number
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
 * Bridges a Lattice {@link EventBus} to an AWS SQS queue: local emits send JSON
 * envelopes to SQS, and a polling loop delivers remote messages back through the bus
 * with explicit `deleteMessage` on ack and visibility release on failure.
 */
export class SqsEventBridge {
  readonly #bus: EventBus
  readonly #client: SqsClient
  readonly #options: SqsEventBridgeOptions
  readonly #origin = `ins_${crypto.randomUUID()}`
  #originalEmit: ((instance: EventInstance) => Promise<void>) | undefined
  #timer: NodeJS.Timeout | undefined
  #running = false
  #inFlightPoll: Promise<number> | undefined

  constructor(bus: EventBus, client: SqsClient, options: SqsEventBridgeOptions) {
    this.#bus = bus
    this.#client = client
    this.#options = options
  }

  get origin(): string {
    return this.#origin
  }

  async start(): Promise<void> {
    if (this.#running) return
    const bus = this.#bus as EventBus & { emit(instance: EventInstance): Promise<void> }
    const originalEmit = bus.emit.bind(bus)
    this.#originalEmit = originalEmit
    this.#running = true

    bus.emit = async (instance: EventInstance): Promise<void> => {
      await this.publish(instance)
      await originalEmit(instance)
    }

    this.#timer = setInterval(() => {
      void this.pollOnce().catch(() => undefined)
    }, this.#options.pollMs ?? 25)
    this.#timer.unref?.()
  }

  async publish(instance: EventInstance): Promise<{ messageId: string }> {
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

    const fifo = this.#options.fifo === true
    return this.#client.sendMessage({
      queueUrl: this.#options.queueUrl,
      body: JSON.stringify(envelope),
      ...(fifo
        ? {
            messageGroupId: this.#options.messageGroupId?.(instance) ?? instance.name,
            messageDeduplicationId: instance.id,
          }
        : {}),
    })
  }

  async pollOnce(): Promise<number> {
    if (!this.#running || this.#inFlightPoll !== undefined) return 0
    const run = this.#pollBatch()
    this.#inFlightPoll = run
    try {
      return await run
    } finally {
      this.#inFlightPoll = undefined
    }
  }

  async #pollBatch(): Promise<number> {
    const consumeUrl = this.#options.consumeQueueUrl ?? this.#options.queueUrl
    let messages: readonly SqsReceivedMessage[]
    try {
      messages = await this.#client.receiveMessages({
        queueUrl: consumeUrl,
        maxNumberOfMessages: 10,
        waitTimeSeconds: this.#options.waitTimeSeconds ?? 0,
      })
    } catch {
      return 0
    }

    let processed = 0
    for (const msg of messages) {
      if (!this.#running) break
      try {
        await this.#deliverRemote(msg.body)
        await this.#client.deleteMessage(consumeUrl, msg.receiptHandle)
        processed += 1
      } catch {
        if (this.#client.changeMessageVisibility !== undefined) {
          await this.#client
            .changeMessageVisibility(
              consumeUrl,
              msg.receiptHandle,
              this.#options.retryVisibilitySeconds ?? 0,
            )
            .catch(() => undefined)
        }
      }
    }
    return processed
  }

  async stop(): Promise<void> {
    this.#running = false
    if (this.#timer !== undefined) {
      clearInterval(this.#timer)
      this.#timer = undefined
    }
    if (this.#inFlightPoll !== undefined) {
      await this.#inFlightPoll.catch(() => undefined)
    }
    if (this.#originalEmit !== undefined) {
      ;(this.#bus as { emit: unknown }).emit = this.#originalEmit
      this.#originalEmit = undefined
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop()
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
