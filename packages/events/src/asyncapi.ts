import type { ApplicationGraph } from "@latticejs/core"
import type { JsonSchema } from "@latticejs/data"

export interface AsyncApiInfo {
  title?: string
  version?: string
  description?: string
}

export interface AsyncApiDocument {
  asyncapi: "3.0.0"
  info: { title: string; version: string; description?: string }
  channels: Record<string, unknown>
  operations: Record<string, unknown>
  components: {
    messages: Record<string, unknown>
    schemas: Record<string, JsonSchema>
  }
}

export interface AsyncApiSchemaContribution {
  readonly kind: "event" | "queue" | "websocket"
  readonly name: string
  readonly address: string
  readonly schemaName?: string
  readonly jsonSchema?: JsonSchema
  readonly description?: string
}

const DOCUMENTS_KEY = Symbol.for("latticejs.asyncapi.documents")
const CONTRIBUTIONS_KEY = Symbol.for("latticejs.asyncapi.contributions")

type DocumentRegistry = WeakMap<object, AsyncApiDocument>
type ContributionsRegistry = WeakMap<object, AsyncApiSchemaContribution[]>

function documentRegistry(): DocumentRegistry {
  const scope = globalThis as { [DOCUMENTS_KEY]?: DocumentRegistry }
  scope[DOCUMENTS_KEY] ??= new WeakMap()
  return scope[DOCUMENTS_KEY]
}

function contributionsRegistry(): ContributionsRegistry {
  const scope = globalThis as { [CONTRIBUTIONS_KEY]?: ContributionsRegistry }
  scope[CONTRIBUTIONS_KEY] ??= new WeakMap()
  return scope[CONTRIBUTIONS_KEY]
}

/**
 * Registers event, queue, or WebSocket schema contributions keyed by the frozen
 * `ApplicationGraph` so multiple plugins (`EventsModule`, `QueuesModule`, `HttpModule`)
 * can enrich one merged AsyncAPI 3.0 document without importing each other.
 */
export function registerAsyncApiContributions(
  graph: object,
  contributions: readonly AsyncApiSchemaContribution[],
): void {
  const reg = contributionsRegistry()
  const existing = reg.get(graph) ?? []
  reg.set(graph, [...existing, ...contributions])
}

/** Stores the generated AsyncAPI 3.0 document keyed by the graph it was derived from. */
export function storeAsyncApiDocument(graph: object, document: AsyncApiDocument): void {
  documentRegistry().set(graph, document)
}

/** Returns the AsyncAPI 3.0 document derived for `graph`, if any module generated one. */
export function asyncApiDocument(graph: object): AsyncApiDocument | undefined {
  return documentRegistry().get(graph)
}

/**
 * Builds an AsyncAPI 3.0.0 specification from an `ApplicationGraph` and any DTO schemas
 * registered by `@latticejs/events` (events, queues) and `@latticejs/http` (WebSockets).
 */
export function buildAsyncApiDocument(
  graph: ApplicationGraph,
  info: AsyncApiInfo = {},
): AsyncApiDocument {
  const contributions = contributionsRegistry().get(graph) ?? []
  const byKey = new Map<string, AsyncApiSchemaContribution>()
  for (const item of contributions) {
    byKey.set(`${item.kind}:${item.name}`, item)
  }

  const channels: Record<string, unknown> = {}
  const operations: Record<string, unknown> = {}
  const messages: Record<string, unknown> = {}
  const schemas: Record<string, JsonSchema> = {}

  const addMessage = (
    messageName: string,
    payloadSchema: JsonSchema | undefined,
    schemaName: string | undefined,
  ): Record<string, string> => {
    if (payloadSchema !== undefined && schemaName !== undefined) {
      schemas[schemaName] = payloadSchema
      messages[messageName] = {
        name: messageName,
        contentType: "application/json",
        payload: { $ref: `#/components/schemas/${schemaName}` },
      }
    } else {
      messages[messageName] = {
        name: messageName,
        contentType: "application/json",
        payload: payloadSchema ?? { type: "object" },
      }
    }
    return { $ref: `#/components/messages/${messageName}` }
  }

  for (const event of graph.events) {
    const contribution = byKey.get(`event:${event.name}`)
    const channelKey = safeKey(`event_${event.name}`)
    const msgKey = safeKey(`${event.name}Event`)
    const msgRef = addMessage(
      msgKey,
      contribution?.jsonSchema,
      contribution?.schemaName ?? event.name,
    )

    channels[channelKey] = {
      address: contribution?.address ?? event.name,
      messages: { [msgKey]: msgRef },
      ...(contribution?.description === undefined ? {} : { description: contribution.description }),
    }

    operations[safeKey(`publish_${event.name}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${channelKey}` },
      messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
    }

    if (event.consumers.length > 0) {
      operations[safeKey(`consume_${event.name}`)] = {
        action: "receive",
        channel: { $ref: `#/channels/${channelKey}` },
        messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
      }
    }
  }

  for (const queue of graph.queues ?? []) {
    const contribution = byKey.get(`queue:${queue.name}`)
    const channelKey = safeKey(`queue_${queue.name}`)
    const msgKey = safeKey(`${queue.name}Job`)
    const msgRef = addMessage(
      msgKey,
      contribution?.jsonSchema,
      contribution?.schemaName ?? `queue_${queue.name}`,
    )

    channels[channelKey] = {
      address: contribution?.address ?? `queue:${queue.name}`,
      messages: { [msgKey]: msgRef },
    }

    operations[safeKey(`enqueue_${queue.name}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${channelKey}` },
      messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
    }

    if (queue.workers > 0) {
      operations[safeKey(`process_${queue.name}`)] = {
        action: "receive",
        channel: { $ref: `#/channels/${channelKey}` },
        messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
      }
    }
  }

  for (const route of graph.routes) {
    if (route.method !== "WS") continue
    const contribution = byKey.get(`websocket:${route.path}`)
    const channelKey = safeKey(`ws_${route.path}`)
    const msgKey = safeKey(`ws_${route.path}_message`)
    const msgRef = addMessage(msgKey, contribution?.jsonSchema ?? { type: "string" }, undefined)

    channels[channelKey] = {
      address: route.path,
      messages: { [msgKey]: msgRef },
    }

    operations[safeKey(`ws_send_${route.path}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${channelKey}` },
      messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
    }
    operations[safeKey(`ws_receive_${route.path}`)] = {
      action: "receive",
      channel: { $ref: `#/channels/${channelKey}` },
      messages: [{ $ref: `#/channels/${channelKey}/messages/${msgKey}` }],
    }
  }

  return {
    asyncapi: "3.0.0",
    info: {
      title: info.title ?? `${graph.root} async API`,
      version: info.version ?? "0.1.0",
      ...(info.description === undefined ? {} : { description: info.description }),
    },
    channels,
    operations,
    components: { messages, schemas },
  }
}

function safeKey(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^_+/, "") || "channel"
}
