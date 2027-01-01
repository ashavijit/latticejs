# Messaging Bridges & Plugins

LatticeJS domain services emit typed events onto the local `EventBus` (`bus.emit(evt)`), preserving Zod/DTO payload validation, `AsyncLocalStorage` correlation IDs (`requestId`, `traceId`), retry backoff, and dead-letter handling. When scaling out horizontally across multiple processes, attach a messaging bridge adapter — and extend the framework itself anywhere with `definePlugin()`.

```bash
npm install latticejs-adapter-redis   # Zero-dep RESP Pub/Sub bridge
npm install latticejs-adapter-nats    # Zero-dep NATS Core + JetStream persistent bridge
npm install latticejs-adapter-kafka   # KafkaJS partition/consumer-group bridge
npm install latticejs-adapter-sqs     # AWS / LocalStack SQS Standard & FIFO bridge
```

## How Event Bridges Work (`origin` Stamp Loop Prevention)

Every messaging bridge intercepts `EventBus.emit()` cleanly on `start()`, serializes the event envelope with a unique per-instance `origin` (`ins_<uuid>`) stamp, publishes to the external broker, and re-injects remote frames back onto local subscribers (skipping frames whose `envelope.origin === bridge.origin` to prevent infinite echo loops).

### 1. NATS Core & JetStream (`latticejs-adapter-nats`)

Zero third-party dependencies — speaks the native NATS wire protocol directly over Node TCP sockets (`NatsClient`, `NatsEventBridge`, `JetStreamClient`, `JetStreamEventBridge`):

```ts
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from "latticejs-core"
import { EVENT_BUS, type EventBus } from "latticejs-events"
import { JetStreamClient, JetStreamEventBridge, NatsClient } from "latticejs-adapter-nats"

@Injectable({ deps: [EVENT_BUS] })
export class NatsBridgeRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #nats: NatsClient
  readonly #bridge: JetStreamEventBridge

  constructor(bus: EventBus) {
    this.#nats = new NatsClient({ servers: [process.env["NATS_URL"] ?? "nats://127.0.0.1:4222"] })
    const js = new JetStreamClient(this.#nats)
    this.#bridge = new JetStreamEventBridge(bus, js, {
      stream: { name: "LATTICE_EVENTS", subjects: ["lattice.events.>"] },
      consumer: { durableName: "orders-workers" },
    })
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.#nats.connect()
    await this.#bridge.start()
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#bridge.stop()
    await this.#nats.close()
  }
}
```

### 2. Kafka Bridge (`latticejs-adapter-kafka`)

`KafkaEventBridge` bridges `EventBus` over Kafka partitions via `KafkaTransport` (using `kafkajs` or any custom transport):

- **Partition keys:** Defaults to `event.id`, or configure `partitionKey: (evt) => evt.payload.tenantId` for strict per-tenant ordering.
- **Headers:** Stamps `x-lattice-event` and `x-lattice-origin` automatically for observability and routing.
- **Consumer groups:** Configure `topic` (`"lattice.events"`) and `groupId` (`"lattice-events"`).

### 3. AWS SQS Bridge (`latticejs-adapter-sqs`)

`SqsEventBridge` publishes and polls SQS queues (`Standard` or `FIFO` with `fifo: true`, automatic `messageGroupId` + `messageDeduplicationId = event.id`, `visibilityTimeout`, `waitTimeSeconds` long-polling, and graceful retry visibility reset on consumer failures). Compatible out of the box with AWS SDK v3 `SQSClient` and LocalStack.

### 4. Redis Pub/Sub Bridge (`RedisEventBridge`)

Zero-dep broadcast bridge (`new RedisEventBridge(bus, redisClient, { channelPrefix: "lattice:" })`) ideal for low-latency WebSocket fan-out across pods sharing Redis.

## Authoring Custom Plugins (`definePlugin`)

Use `definePlugin()` (`packages/core/src/application/plugin.ts`) when extending the Application Graph, registering transports, or installing global lifecycle/health listeners cleanly across multiple apps:

```ts
import { definePlugin, type Plugin } from "latticejs-core"

export const metricsPlugin = (endpoint = "/metrics"): Plugin =>
  definePlugin({
    name: "prometheus-metrics",
    setup({ graph, logger }) {
      logger.debug("Inspecting routes prior to freeze", { count: graph.routes.length })
    },
    finalize(graph) {
      // Runs on the immutable post-merge graph during both Application.create() and Application.inspect()
      console.log(`Finalized ${graph.modules.length} modules for metrics endpoint ${endpoint}`)
    },
    start({ addLifecycleListener }) {
      addLifecycleListener("metrics-collector", {
        onHealthCheck: () => true,
        onApplicationShutdown: () => {
          // Flush gauges before pod exits
        },
      })
    },
  })
```

Attach custom plugins at bootstrap via `Application.create(AppModule, { plugins: [metricsPlugin()] })`. Note: whenever a plugin owns per-application state (caches, registries, timers), export a factory `() => definePlugin(...)` (`PluginFactory`) so parallel Vitest apps never leak state between runs.

## Related Reading

- [Domain Events, Outbox & Sagas](/docs/guides/events-outbox-and-sagas) — Pairing bridges cleanly with atomic `Outbox`.
- [HTTP Transport Adapters](/docs/adapters/http-adapters) — Custom `HttpAdapter` authoring.
- [API Reference: `latticejs-events`](/docs/packages/events) — `EventBus` retry & dead-letter APIs.
