import { createServer, type Server } from "node:http"
import { HttpSqsClient, SqsEventBridge } from "@latticejs/adapter-sqs"
import { string, uuid } from "@latticejs/data"
import { EventBus, event } from "@latticejs/events"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

interface StoredMessage {
  messageId: string
  receiptHandle: string
  body: string
  inFlightUntil: number
  attrs?: Record<string, string>
}

class FakeSqsServer {
  readonly #queues = new Map<string, StoredMessage[]>()
  #server: Server | undefined
  url = ""

  async listen(): Promise<string> {
    this.#server = createServer((req, res) => {
      const target = String(req.headers["x-amz-target"] ?? "")
      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
          string,
          unknown
        >
        const queueUrl = String(payload["QueueUrl"] ?? "")
        const list = this.#queues.get(queueUrl) ?? []
        this.#queues.set(queueUrl, list)

        if (target === "AmazonSQS.SendMessage") {
          const messageId = `msg_${crypto.randomUUID()}`
          list.push({
            messageId,
            receiptHandle: `rcpt_${crypto.randomUUID()}`,
            body: String(payload["MessageBody"] ?? ""),
            inFlightUntil: 0,
            attrs: {
              ...(payload["MessageGroupId"] === undefined
                ? {}
                : { MessageGroupId: String(payload["MessageGroupId"]) }),
            },
          })
          res.setHeader("content-type", "application/x-amz-json-1.0")
          res.end(JSON.stringify({ MessageId: messageId }))
          return
        }

        if (target === "AmazonSQS.ReceiveMessage") {
          const now = Date.now()
          const max = Number(payload["MaxNumberOfMessages"] ?? 10)
          const visible = list.filter((m) => m.inFlightUntil <= now).slice(0, max)
          for (const msg of visible) msg.inFlightUntil = now + 30_000
          res.setHeader("content-type", "application/x-amz-json-1.0")
          res.end(
            JSON.stringify({
              Messages: visible.map((m) => ({
                MessageId: m.messageId,
                ReceiptHandle: m.receiptHandle,
                Body: m.body,
                Attributes: m.attrs,
              })),
            }),
          )
          return
        }

        if (target === "AmazonSQS.DeleteMessage") {
          const handle = String(payload["ReceiptHandle"] ?? "")
          this.#queues.set(
            queueUrl,
            list.filter((m) => m.receiptHandle !== handle),
          )
          res.setHeader("content-type", "application/x-amz-json-1.0")
          res.end("{}")
          return
        }

        res.statusCode = 400
        res.end("Unsupported action")
      })
    })

    await new Promise<void>((resolve) => this.#server?.listen(0, "127.0.0.1", resolve))
    const addr = this.#server?.address() as { port: number }
    this.url = `http://127.0.0.1:${addr.port}`
    return this.url
  }

  remaining(queueUrl: string): number {
    return (this.#queues.get(queueUrl) ?? []).length
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.#server?.close(() => resolve()))
  }
}

let fakeSqs: FakeSqsServer

beforeAll(async () => {
  fakeSqs = new FakeSqsServer()
  await fakeSqs.listen()
})

afterAll(async () => {
  await fakeSqs.close()
})

describe("SQS adapter", () => {
  const InvoiceQueued = event("SqsInvoiceQueued", { invoiceId: uuid(), plan: string() })

  it("publishes to SQS over HTTP and consumes & deletes messages cleanly", async () => {
    const client = new HttpSqsClient({ endpoint: fakeSqs.url })
    const producerBus = new EventBus()
    const consumerBus = new EventBus()
    consumerBus.registerDefinition(InvoiceQueued)

    const seenConsumer: string[] = []
    consumerBus.subscribe({
      eventName: InvoiceQueued.eventName,
      handlerName: "worker",
      dispatch: async (evt) => {
        seenConsumer.push(evt.id)
      },
    })

    await producerBus.start()
    await consumerBus.start()

    const queueUrl = `${fakeSqs.url}/000000000000/orders.fifo`
    const producer = new SqsEventBridge(producerBus, client, {
      queueUrl,
      consumeQueueUrl: `${fakeSqs.url}/unused`,
      fifo: true,
    })
    const consumer = new SqsEventBridge(consumerBus, client, { queueUrl, pollMs: 15 })

    await producer.start()
    await consumer.start()

    const evt = InvoiceQueued({
      invoiceId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
      plan: "pro",
    })
    await producerBus.emit(evt)

    await vi.waitFor(() => {
      expect(seenConsumer).toEqual([evt.id])
      expect(fakeSqs.remaining(queueUrl)).toBe(0)
    })

    await producer.stop()
    await consumer.stop()
  })
})
