import {
  defineModule,
  definePlugin,
  eventId,
  LOGGER,
  type Logger,
  type ModuleDefinition,
  type Plugin,
  token,
  workflowId,
} from "@latticejs/core"
import type { Repository } from "@latticejs/data"
import type { EventInstance } from "./event.js"
import { EVENT_BUS } from "./events-module.js"
import type { RetryOptions } from "./retry.js"
// biome-ignore lint/style/useImportType: WorkflowDefinition appears in a doc example.
import { type WorkflowDefinition } from "./workflow.js"
import { WorkflowEngine, WorkflowFailed, type WorkflowRunRecord } from "./workflow-engine.js"
import { InMemoryWorkflowStore } from "./workflow-store.js"

/** The application workflow engine. */
export const WORKFLOW_ENGINE = token<WorkflowEngine>("WorkflowEngine")

/**
 * The variance-erased alias for heterogeneous workflow lists — the same role
 * `AnyEventDefinition` plays for events.
 */
// biome-ignore lint/suspicious/noExplicitAny: contravariant input position requires any here.
export type AnyWorkflowDefinition = WorkflowDefinition<any>

export interface WorkflowsModuleOptions {
  workflows: readonly AnyWorkflowDefinition[]
  /**
   * Where runs persist. Defaults to {@link InMemoryWorkflowStore}; production deployments
   * that need crash recovery point this at a database repository.
   */
  store?: Repository<WorkflowRunRecord>
  /** Fallback retry policy for steps that do not declare their own. */
  retry?: RetryOptions
  /** Sweep for interrupted runs during application start. Default true. */
  resumeOnStart?: boolean
}

/**
 * Provides the {@link WorkflowEngine} and puts every workflow in the Application Graph.
 *
 * Workflows with a `trigger` are subscribed to the event bus — `EventsModule` must be
 * imported alongside — and each triggering event starts one run with the event's payload as
 * input. The run id is derived from the event id, so a re-delivered event (the bus is
 * at-least-once) does not start a second run.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [
 *     EventsModule.forRoot({ events: [TenantSignedUp] }),
 *     WorkflowsModule.forRoot({ workflows: [ProvisionTenant] }),
 *   ],
 * })
 * class AppModule {}
 * ```
 */
export const WorkflowsModule = {
  forRoot(options: WorkflowsModuleOptions): ModuleDefinition {
    return defineModule({
      name: "workflows",
      global: true,
      internal: true,
      providers: [
        {
          provide: WORKFLOW_ENGINE,
          inject: [LOGGER],
          useFactory: (logger: Logger) => {
            const engine = new WorkflowEngine(options.store ?? new InMemoryWorkflowStore(), {
              logger: logger.child({ component: "workflows" }),
              ...(options.retry === undefined ? {} : { retry: options.retry }),
            })
            for (const definition of options.workflows) {
              engine.register(definition)
            }
            return engine
          },
        },
      ],
      exports: [WORKFLOW_ENGINE],
      plugins: [() => createWorkflowsPlugin(options)],
    })
  },
}

function createWorkflowsPlugin(options: WorkflowsModuleOptions): Plugin {
  return definePlugin({
    name: "workflows",

    setup({ addWorkflows, addEdges }) {
      const sorted = [...options.workflows].sort((a, b) =>
        a.workflowName.localeCompare(b.workflowName),
      )

      addWorkflows(
        sorted.map((definition) => ({
          id: workflowId(definition.workflowName),
          name: definition.workflowName,
          module: "module:workflows",
          steps: definition.steps.map((step) => step.name),
          trigger: definition.trigger ?? null,
        })),
      )

      addEdges(
        sorted
          .filter((definition) => definition.trigger !== undefined)
          .map((definition) => ({
            id: `${eventId(definition.trigger as string)}->${workflowId(definition.workflowName)}`,
            from: eventId(definition.trigger as string),
            to: workflowId(definition.workflowName),
            kind: "triggers" as const,
          })),
      )
    },

    async start({ container, logger }) {
      const engine = await container.resolve(WORKFLOW_ENGINE)
      const triggered = options.workflows.filter((definition) => definition.trigger !== undefined)

      if (triggered.length > 0) {
        const bus = await container.resolve(EVENT_BUS).catch(() => {
          throw new Error(
            "Workflows declare event triggers but the event bus is not available. " +
              "Import EventsModule.forRoot() alongside WorkflowsModule.",
          )
        })

        for (const definition of triggered) {
          bus.subscribe({
            eventName: definition.trigger as string,
            handlerName: `workflow:${definition.workflowName}`,
            // The engine retries steps itself; bus-level retry would multiply budgets.
            retry: { attempts: 1 },
            dispatch: async (instance: EventInstance) => {
              const runId = `run_${definition.workflowName}_${instance.id}`
              try {
                await engine.start(definition, instance.payload as never, {
                  runId,
                  ...(instance.correlation === undefined
                    ? {}
                    : { correlation: instance.correlation }),
                })
              } catch (error) {
                if (error instanceof WorkflowFailed) {
                  // Already compensated and persisted — a bus-level rethrow would only
                  // re-run an entire workflow whose failure is final.
                  return
                }
                if (isDuplicateRun(error)) {
                  logger.debug("Duplicate trigger delivery ignored", {
                    workflow: definition.workflowName,
                    runId,
                  })
                  return
                }
                throw error
              }
            },
          })
        }
      }

      if (options.resumeOnStart !== false) {
        const resumed = await engine.resume()
        if (resumed > 0) {
          logger.info("Resumed interrupted workflow runs", { count: resumed })
        }
      }
    },
  })
}

function isDuplicateRun(error: unknown): boolean {
  return error instanceof Error && /already exists|duplicate|unique/i.test(error.message)
}
