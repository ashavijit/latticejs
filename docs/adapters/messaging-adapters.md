# Messaging & Event Adapters

Cross-instance bridges that connect `EventBus` and transactional `Outbox` relays to distributed brokers without changing handler code.

---

## `latticejs-adapter-nats`

Zero-dependency NATS text-protocol client (`NatsClient`, `NatsEventBridge`) plus durable JetStream streams and pull consumers (`JetStreamClient`, `JetStreamEventBridge`).

```ts
import { NatsClient, NatsEventBridge } from "latticejs-adapter-nats"

const client = new NatsClient({ url: process.env["NATS_URL"] })
const bridge = new NatsEventBridge({ client, bus })
await bridge.start()
```

For persisted streams, use `JetStreamClient` and `JetStreamEventBridge` with `JetStreamStreamConfig` and `JetStreamConsumerConfig`.

---

## `latticejs-adapter-kafka`

Kafka topic event bridge and outbox relay with KafkaJS compatibility (`KafkaEventBridge`, `createKafkaJsTransport`). Accepts any `KafkaTransport` or wraps a `KafkaJsClientLike` producer/consumer pair.

```ts
import { KafkaEventBridge, createKafkaJsTransport } from "latticejs-adapter-kafka"
```

---

## `latticejs-adapter-sqs`

Queue-backed event delivery over AWS SQS (`SqsEventBridge`) and a lightweight HTTP client (`HttpSqsClient`) supporting AWS SQS and LocalStack endpoints with visibility backoff and FIFO support.

```ts
import { HttpSqsClient, SqsEventBridge } from "latticejs-adapter-sqs"
```
