import {
  defineModule,
  definePlugin,
  LOGGER,
  type Logger,
  type ModuleDefinition,
  type Plugin,
  queueId,
  token,
} from "@latticejs/core"
import type { Repository } from "@latticejs/data"
import {
  type AsyncApiSchemaContribution,
  buildAsyncApiDocument,
  registerAsyncApiContributions,
  storeAsyncApiDocument,
} from "./asyncapi.js"
import { JobQueue, type JobQueueOptions, type JobRecord, type WorkerOptions } from "./job-queue.js"
import { InMemoryRepository } from "./memory-repository.js"
import type { AnyQueueDefinition } from "./queue.js"
import type { RetryOptions } from "./retry.js"

/** The application job queue. */
export const JOB_QUEUE = token<JobQueue>("JobQueue")

export interface QueuesModuleOptions {
  /** Workers to run in this process. A queue may also be enqueue-only here. */
  workers?: readonly WorkerOptions[]
  /** Queues this process enqueues to without processing — still shown in the graph. */
  queues?: readonly AnyQueueDefinition[]
  /**
   * Where jobs persist. Defaults to the in-memory store; production deployments that need
   * jobs to survive a restart point this at a database repository.
   */
  store?: Repository<JobRecord>
  /** How often workers poll for due jobs, in milliseconds. */
  pollMs?: number
  /** Fallback retry policy for workers that do not declare their own. */
  retry?: RetryOptions
  /** Visibility lease duration for claimed jobs, in milliseconds. */
  leaseMs?: number
  /** Maximum time shutdown waits for in-flight jobs, in milliseconds. */
  shutdownTimeoutMs?: number
}

/**
 * Provides the {@link JobQueue} and puts every queue in the Application Graph.
 *
 * At startup, crashed `active` jobs are returned to `pending` and the polling workers
 * start; shutdown stops polling and waits for in-flight jobs. Handlers are at-least-once —
 * `jobId` is the idempotency key.
 *
 * @example
 * ```ts
 * const SendEmail = defineQueue("send-email", { to: string(), subject: string() })
 *
 * @Module({
 *   imports: [
 *     QueuesModule.forRoot({
 *       workers: [{ queue: SendEmail, concurrency: 4, handle: ({ payload }) => mailer.send(payload) }],
 *     }),
 *   ],
 * })
 * class AppModule {}
 * ```
 */
export const QueuesModule = {
  forRoot(options: QueuesModuleOptions = {}): ModuleDefinition {
    return defineModule({
      name: "queues",
      global: true,
      internal: true,
      providers: [
        {
          provide: JOB_QUEUE,
          inject: [LOGGER],
          useFactory: (logger: Logger) => {
            const queueOptions: JobQueueOptions = {
              logger: logger.child({ component: "queues" }),
              ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
              ...(options.retry === undefined ? {} : { retry: options.retry }),
              ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
              ...(options.shutdownTimeoutMs === undefined
                ? {}
                : { shutdownTimeoutMs: options.shutdownTimeoutMs }),
            }
            const jobs = new JobQueue(
              options.store ?? new InMemoryRepository<JobRecord>(),
              queueOptions,
            )
            for (const definition of options.queues ?? []) {
              jobs.registerQueue(definition)
            }
            for (const worker of options.workers ?? []) {
              jobs.registerWorker(worker)
            }
            return jobs
          },
        },
      ],
      exports: [JOB_QUEUE],
      plugins: [() => createQueuesPlugin(options)],
    })
  },
}

function createQueuesPlugin(options: QueuesModuleOptions): Plugin {
  return definePlugin({
    name: "queues",

    setup({ addQueues }) {
      const workers = new Map<string, number>()
      for (const worker of options.workers ?? []) {
        workers.set(
          worker.queue.queueName,
          (workers.get(worker.queue.queueName) ?? 0) + (worker.concurrency ?? 1),
        )
      }
      for (const definition of options.queues ?? []) {
        if (!workers.has(definition.queueName)) workers.set(definition.queueName, 0)
      }

      addQueues(
        [...workers.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, workerCount]) => ({
            id: queueId(name),
            name,
            module: "module:queues",
            workers: workerCount,
          })),
      )
    },

    finalize(graph) {
      const seen = new Map<string, AnyQueueDefinition>()
      for (const definition of options.queues ?? []) {
        seen.set(definition.queueName, definition)
      }
      for (const worker of options.workers ?? []) {
        seen.set(worker.queue.queueName, worker.queue)
      }
      const contributions: AsyncApiSchemaContribution[] = [...seen.values()].map((definition) => ({
        kind: "queue",
        name: definition.queueName,
        address: `queue:${definition.queueName}`,
        ...(definition.contract === undefined
          ? {}
          : {
              schemaName: definition.contract.name,
              jsonSchema: definition.contract.jsonSchema(),
            }),
      }))
      registerAsyncApiContributions(graph, contributions)
      storeAsyncApiDocument(graph, buildAsyncApiDocument(graph))
    },

    async start({ container, logger, addLifecycleListener }) {
      const jobs = await container.resolve(JOB_QUEUE)

      const recovered = await jobs.recover()
      if (recovered > 0) {
        logger.info("Recovered jobs left active by a previous process", { count: recovered })
      }

      jobs.start()
      addLifecycleListener("queues", jobs)
    },
  })
}
