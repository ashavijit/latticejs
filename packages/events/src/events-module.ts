import {
  createContext,
  defineModule,
  definePlugin,
  eventId,
  LOGGER,
  type Logger,
  type ModuleDefinition,
  type Plugin,
  runInContext,
  token,
} from "@latticejs/core"
import {
  type AsyncApiSchemaContribution,
  buildAsyncApiDocument,
  registerAsyncApiContributions,
  storeAsyncApiDocument,
} from "./asyncapi.js"
import { EventBus } from "./bus.js"
import type { AnyEventDefinition, EventInstance } from "./event.js"
import { type HandlerBinding, readDefinitionHandlers, readEventHandlers } from "./handler.js"
import type { RetryOptions } from "./retry.js"

/** The application event bus. */
export const EVENT_BUS = token<EventBus>("EventBus")

export interface EventsModuleOptions {
  /** Fallback retry policy for handlers that do not declare their own. */
  retry?: RetryOptions
  /**
   * Definitions to register even when nothing consumes them yet.
   *
   * Consumed events register themselves; declaring producers-only events here puts them in
   * the graph and makes them reconstructable by an outbox relay.
   */
  events?: readonly AnyEventDefinition[]
}

interface DiscoveredHandler extends HandlerBinding {
  readonly providerId: string
  readonly providerName: string
}

/**
 * Provides the event bus and wires every discovered handler to it.
 *
 * Handlers are found in the Application Graph — `@OnEvent` methods on providers and
 * `defineHandler` definitions — so `lattice graph` shows each event with its consumers, and
 * a handler in a module that is not imported is (correctly) not wired.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [EventsModule.forRoot({ events: [UserCreated] })],
 *   providers: [WelcomeEmails],
 * })
 * class AppModule {}
 * ```
 */
export const EventsModule = {
  forRoot(options: EventsModuleOptions = {}): ModuleDefinition {
    return defineModule({
      name: "events",
      global: true,
      internal: true,
      providers: [
        {
          provide: EVENT_BUS,
          inject: [LOGGER],
          useFactory: (logger: Logger) =>
            new EventBus({
              logger: logger.child({ component: "events" }),
              ...(options.retry === undefined ? {} : { retry: options.retry }),
            }),
        },
      ],
      exports: [EVENT_BUS],
      plugins: [() => createEventsPlugin(options)],
    })
  },
}

function createEventsPlugin(options: EventsModuleOptions): Plugin {
  const discovered: DiscoveredHandler[] = []

  return definePlugin({
    name: "events",

    setup({ graph, bindings, addEvents, addEdges }) {
      for (const node of graph.providers) {
        const provider = bindings.instances.get(node.id)
        if (provider === undefined) continue

        const bindingsFound = [
          ...(provider.target === undefined ? [] : (readEventHandlers(provider.target) ?? [])),
          ...(readDefinitionHandlers(provider.token) ?? []),
        ]

        for (const binding of bindingsFound) {
          discovered.push({ ...binding, providerId: node.id, providerName: node.name })
        }
      }

      const byEvent = new Map<string, DiscoveredHandler[]>()
      for (const handler of discovered) {
        const list = byEvent.get(handler.eventName) ?? []
        list.push(handler)
        byEvent.set(handler.eventName, list)
      }
      for (const definition of options.events ?? []) {
        if (!byEvent.has(definition.eventName)) byEvent.set(definition.eventName, [])
      }

      addEvents(
        [...byEvent.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, handlers]) => ({
            id: eventId(name),
            name,
            module: "module:events",
            producers: [],
            consumers: handlers.map((handler) => `${handler.providerId}#${handler.method}`),
          })),
      )

      addEdges(
        discovered.map((handler) => ({
          id: `${handler.providerId}#${handler.method}->${eventId(handler.eventName)}`,
          from: handler.providerId,
          to: eventId(handler.eventName),
          kind: "consumes" as const,
        })),
      )
    },

    finalize(graph) {
      const contributions: AsyncApiSchemaContribution[] = (options.events ?? []).map(
        (definition) => ({
          kind: "event",
          name: definition.eventName,
          address: definition.eventName,
          schemaName: definition.contract.name,
          jsonSchema: definition.contract.jsonSchema(),
        }),
      )
      registerAsyncApiContributions(graph, contributions)
      storeAsyncApiDocument(graph, buildAsyncApiDocument(graph))
    },

    async start({ container, logger, addLifecycleListener }) {
      const bus = await container.resolve(EVENT_BUS)

      for (const definition of options.events ?? []) {
        bus.registerDefinition(definition)
      }

      for (const handler of discovered) {
        bus.subscribe({
          eventName: handler.eventName,
          handlerName: `${handler.providerName}.${handler.method}`,
          ...(handler.retry === undefined ? {} : { retry: handler.retry }),
          dispatch: async (instance: EventInstance) => {
            const scope = container.createRequestScope()
            const context = createContext({
              container,
              scope,
              logger,
              ...(instance.correlation === undefined ? {} : { correlation: instance.correlation }),
            })

            try {
              await runInContext(context, async () => {
                const target = (await container.resolveById(handler.providerId, scope)) as Record<
                  string,
                  (event: EventInstance, ctx: typeof context) => unknown
                >
                await target[handler.method]?.(instance, context)
              })
            } finally {
              await container.closeScope(scope)
            }
          },
        })
      }

      addLifecycleListener("events", {
        onApplicationBootstrap: () => bus.start(),
        onApplicationShutdown: () => bus.stop(),
      })
    },
  })
}
