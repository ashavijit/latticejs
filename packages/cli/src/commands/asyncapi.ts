import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import type { ApplicationGraph } from "@latticejs/core"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

const DOCUMENTS_KEY = Symbol.for("latticejs.asyncapi.documents")
const CONTRIBUTIONS_KEY = Symbol.for("latticejs.asyncapi.contributions")

interface Contribution {
  readonly kind: "event" | "queue" | "websocket"
  readonly name: string
  readonly address: string
  readonly schemaName?: string
  readonly jsonSchema?: Record<string, unknown>
  readonly description?: string
}

function documentFor(graph: object): unknown {
  const scope = globalThis as { [DOCUMENTS_KEY]?: WeakMap<object, unknown> }
  return scope[DOCUMENTS_KEY]?.get(graph)
}

function buildFallbackAsyncApi(graph: ApplicationGraph): Record<string, unknown> {
  const scope = globalThis as { [CONTRIBUTIONS_KEY]?: WeakMap<object, Contribution[]> }
  const contributions = scope[CONTRIBUTIONS_KEY]?.get(graph) ?? []
  const byKey = new Map<string, Contribution>()
  for (const item of contributions) byKey.set(`${item.kind}:${item.name}`, item)

  const channels: Record<string, unknown> = {}
  const operations: Record<string, unknown> = {}
  const messages: Record<string, unknown> = {}
  const schemas: Record<string, unknown> = {}

  const addMessage = (
    msgKey: string,
    schema: Record<string, unknown> | undefined,
    schemaName: string | undefined,
  ): Record<string, string> => {
    if (schema !== undefined && schemaName !== undefined) {
      schemas[schemaName] = schema
      messages[msgKey] = {
        name: msgKey,
        contentType: "application/json",
        payload: { $ref: `#/components/schemas/${schemaName}` },
      }
    } else {
      messages[msgKey] = {
        name: msgKey,
        contentType: "application/json",
        payload: schema ?? { type: "object" },
      }
    }
    return { $ref: `#/components/messages/${msgKey}` }
  }

  for (const event of graph.events) {
    const item = byKey.get(`event:${event.name}`)
    const ch = safeKey(`event_${event.name}`)
    const msg = safeKey(`${event.name}Event`)
    const ref = addMessage(msg, item?.jsonSchema, item?.schemaName ?? event.name)
    channels[ch] = { address: item?.address ?? event.name, messages: { [msg]: ref } }
    operations[safeKey(`publish_${event.name}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${ch}` },
      messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
    }
    if (event.consumers.length > 0) {
      operations[safeKey(`consume_${event.name}`)] = {
        action: "receive",
        channel: { $ref: `#/channels/${ch}` },
        messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
      }
    }
  }

  for (const queue of graph.queues ?? []) {
    const item = byKey.get(`queue:${queue.name}`)
    const ch = safeKey(`queue_${queue.name}`)
    const msg = safeKey(`${queue.name}Job`)
    const ref = addMessage(msg, item?.jsonSchema, item?.schemaName ?? `queue_${queue.name}`)
    channels[ch] = { address: item?.address ?? `queue:${queue.name}`, messages: { [msg]: ref } }
    operations[safeKey(`enqueue_${queue.name}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${ch}` },
      messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
    }
    if (queue.workers > 0) {
      operations[safeKey(`process_${queue.name}`)] = {
        action: "receive",
        channel: { $ref: `#/channels/${ch}` },
        messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
      }
    }
  }

  for (const route of graph.routes) {
    if (route.method !== "WS") continue
    const item = byKey.get(`websocket:${route.path}`)
    const ch = safeKey(`ws_${route.path}`)
    const msg = safeKey(`ws_${route.path}_message`)
    const ref = addMessage(msg, item?.jsonSchema ?? { type: "string" }, undefined)
    channels[ch] = { address: route.path, messages: { [msg]: ref } }
    operations[safeKey(`ws_send_${route.path}`)] = {
      action: "send",
      channel: { $ref: `#/channels/${ch}` },
      messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
    }
    operations[safeKey(`ws_receive_${route.path}`)] = {
      action: "receive",
      channel: { $ref: `#/channels/${ch}` },
      messages: [{ $ref: `#/channels/${ch}/messages/${msg}` }],
    }
  }

  return {
    asyncapi: "3.0.0",
    info: { title: `${graph.root} async API`, version: "0.1.0" },
    channels,
    operations,
    components: { messages, schemas },
  }
}

function safeKey(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^_+/, "") || "channel"
}

/** Emits the AsyncAPI 3.0 document generated from events, queues, and WebSocket endpoints. */
export const asyncapiCommand = defineCommand({
  name: "asyncapi",
  summary: "Generate the AsyncAPI 3.0 document.",
  description:
    "Builds the application graph and emits an AsyncAPI 3.0.0 specification from declared events, background queues, and WebSocket endpoints.",
  flags: {
    out: {
      type: "string",
      short: "o",
      placeholder: "file",
      description: "Write to a file instead of stdout.",
    },
  },
  examples: ["lattice asyncapi > asyncapi.json", "lattice asyncapi --out asyncapi.json"],

  async run({ args, cwd, out, err }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)
    const document = documentFor(graph) ?? buildFallbackAsyncApi(graph)

    const channels = (document as { channels?: Record<string, unknown> }).channels ?? {}
    if (Object.keys(channels).length === 0 && !existsSync(project.configPath)) {
      err(color.red("  No async channels found."))
      return ExitCode.Failure
    }

    const rendered = `${JSON.stringify(document, null, 2)}\n`
    const target = args.flags["out"] as string | undefined

    if (target === undefined) {
      out(rendered.trimEnd())
      return ExitCode.Ok
    }

    const path = isAbsolute(target) ? target : join(project.root, target)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, rendered)
    err(`  ${symbol.success()} Wrote ${color.bold(path)}`)
    return ExitCode.Ok
  },
})
