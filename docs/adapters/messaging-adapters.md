# Messaging and Event Adapters

Cross-instance event bridges and queue relays connecting `latticejs-events` (`EventBus`, transactional `Outbox`, `WorkflowEngine`) to distributed brokers. Event handlers remain 100% unaware of whether an event arrived locally in-process or remotely via NATS, Kafka, or SQS.

**Packages:** `latticejs-adapter-nats`, `latticejs-adapter-kafka`, `latticejs-adapter-sqs` (`v0.1.0`)

---

## 1. `latticejs-adapter-nats` (Core NATS + JetStream)

Speaks the NATS text protocol over raw sockets with **zero runtime dependencies**, alongside durable stream and pull-consumer support via **NATS JetStream**.

```ts
import {
  JetStreamClient,
  JetStreamEventBridge,
  NatsClient,
  NatsEventBridge,
} from "latticejs-adapter-nats"

const client = new NatsClient({ url: process.env["NATS_URL"] ?? "nats://127.0.0.1:4222" })
const bridge = new NatsEventBridge({ client, bus })
await bridge.start()
```

For durable streams where messages survive subscriber restarts:
- `JetStreamClient` manages stream creation (`JetStreamStreamConfig`) and durable consumer policies (`JetStreamConsumerConfig`).
- `JetStreamEventBridge` bridges acknowledged JetStream deliveries back into `EventBus` with at-least-once guarantees.

---

## 2. `latticejs-adapter-kafka` (Kafka Topics + KafkaJS Bridge)

Connects LatticeJS events and `Outbox` relays to Apache Kafka topics via `KafkaEventBridge`. Uses a minimal structural `KafkaTransport` contract plus a built-in `createKafkaJsTransport()` wrapper so existing KafkaJS clients plug straight in.

```ts
import { createKafkaJsTransport, KafkaEventBridge } from "latticejs-adapter-kafka"

const transport = createKafkaJsTransport(kafkaJsClient, { topicPrefix: "orders" })
const bridge = new KafkaEventBridge({ bus, transport })
await bridge.start()
```

---

## 3. `latticejs-adapter-sqs` (AWS SQS + LocalStack)

Provides queue-backed event delivery via `SqsEventBridge` paired with `HttpSqsClient` (supporting both AWS SQS HTTPS endpoints and LocalStack URLs for local integration testing). Supports visibility-timeout backoff and deduplication IDs for `.fifo` queues.

```ts
import { HttpSqsClient, SqsEventBridge } from "latticejs-adapter-sqs"

const sqs = new HttpSqsClient({ endpoint: "http://127.0.0.1:4566", region: "us-east-1" })
const bridge = new SqsEventBridge({
  client: sqs,
  queueUrl: "http://127.0.0.1:4566/000000000000/orders-events",
  bus,
})
await bridge.start()
```
