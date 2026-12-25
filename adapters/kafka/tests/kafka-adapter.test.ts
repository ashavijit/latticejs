import {
  createKafkaJsTransport,
  KafkaEventBridge,
  type KafkaJsClientLike,
  type KafkaMessage,
  type KafkaTransport,
} from "@latticejs/adapter-kafka"
import { string, uuid } from "@latticejs/data"
import { EventBus, event } from "@latticejs/events"
import { describe, expect, it, vi } from "vitest"

class FakeKafkaCluster {
  readonly #topics = new Map<string, KafkaMessage[]>()
  readonly #consumers = new Map<
    string,
    {
      topic: string
      handler: (
        m: KafkaMessage,
        meta: { topic: string; partition: number; offset: string },
      ) => Promise<void>
    }[]
  >()

  createTransport(): KafkaTransport {
    let ownGroup: string | undefined
    return {
      connect: async () => undefined,
      disconnect: async () => {
        if (ownGroup !== undefined) this.#consumers.delete(ownGroup)
      },
      publish: async (topic, messages) => {
        const log = this.#topics.get(topic) ?? []
        for (const msg of messages) {
          const offset = String(log.length)
          log.push(msg)
          this.#topics.set(topic, log)
          for (const groupHandlers of this.#consumers.values()) {
            const first = groupHandlers.find((entry) => entry.topic === topic)
            if (first !== undefined) {
              await first.handler(msg, { topic, partition: 0, offset })
            }
          }
        }
      },
      subscribe: async (topic, groupId, handler) => {
        ownGroup = groupId
        const list = this.#consumers.get(groupId) ?? []
        list.push({ topic, handler })
        this.#consumers.set(groupId, list)
      },
    }
  }
}

describe("Kafka event bridge", () => {
  const PaymentCaptured = event("KafkaPaymentCaptured", {
    paymentId: uuid(),
    currency: string(),
  })

  it("fans events across consumer groups without re-delivering to origin", async () => {
    const cluster = new FakeKafkaCluster()
    const busA = new EventBus()
    const busB = new EventBus()
    busB.registerDefinition(PaymentCaptured)

    const seenA: string[] = []
    const seenB: string[] = []
    busA.subscribe({
      eventName: PaymentCaptured.eventName,
      handlerName: "a",
      dispatch: async (evt) => {
        seenA.push(evt.id)
      },
    })
    busB.subscribe({
      eventName: PaymentCaptured.eventName,
      handlerName: "b",
      dispatch: async (evt) => {
        seenB.push(evt.id)
      },
    })
    await busA.start()
    await busB.start()

    const bridgeA = new KafkaEventBridge(busA, cluster.createTransport(), {
      topic: "payments",
      groupId: "svc-a",
    })
    const bridgeB = new KafkaEventBridge(busB, cluster.createTransport(), {
      topic: "payments",
      groupId: "svc-b",
    })
    await bridgeA.start()
    await bridgeB.start()

    const evt = PaymentCaptured({
      paymentId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
      currency: "USD",
    })
    await busA.emit(evt)

    await vi.waitFor(() => {
      expect(seenB).toEqual([evt.id])
    })
    expect(seenA).toEqual([evt.id])

    await bridgeA.stop()
    await bridgeB.stop()
  })

  it("bridges kafkajs client shape cleanly", async () => {
    const sent: unknown[] = []
    const handlers: ((p: {
      topic: string
      partition: number
      message: {
        key?: Buffer | null
        value?: Buffer | null
        offset: string
        headers?: Record<string, unknown>
      }
    }) => Promise<void>)[] = []

    const fakeKafkaJs: KafkaJsClientLike = {
      producer: () => ({
        connect: async () => undefined,
        disconnect: async () => undefined,
        send: async (input) => {
          sent.push(input)
        },
      }),
      consumer: () => ({
        connect: async () => undefined,
        disconnect: async () => undefined,
        subscribe: async () => undefined,
        run: async ({ eachMessage }) => {
          handlers.push(eachMessage)
        },
      }),
    }

    const transport = createKafkaJsTransport(fakeKafkaJs)
    const received: string[] = []
    await transport.connect()
    await transport.subscribe("orders", "g1", async (msg) => {
      received.push(String(msg.value))
    })
    await transport.publish("orders", [{ key: "k1", value: "v1" }])
    expect(sent).toHaveLength(1)

    await handlers[0]?.({
      topic: "orders",
      partition: 0,
      message: { key: Buffer.from("k1"), value: Buffer.from("hello"), offset: "0" },
    })
    expect(received).toEqual(["hello"])
    await transport.disconnect()
  })
})
