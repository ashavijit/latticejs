import type { Correlation, Logger } from "@latticejs/core"
import { currentContext } from "@latticejs/core"
import type { Repository, Row } from "@latticejs/data"
import type { AnyQueueDefinition, QueuePayload } from "./queue.js"
import { type RetryOptions, resolveRetry } from "./retry.js"

export type JobStatus = "pending" | "active" | "completed" | "failed"

/** One job, as persisted. */
export interface JobRecord extends Row {
  id: string
  queue: string
  payload: unknown
  status: JobStatus
  /** Attempts consumed so far; the first execution is attempt 1. */
  attempts: number
  maxAttempts: number
  /** ISO instant before which the job must not run — enqueue delay and retry backoff. */
  runAt: string
  lastError: string | null
  correlation: Correlation | null
  createdAt: string
  updatedAt: string
}

export interface EnqueueOptions {
  /** Do not run before this many milliseconds from now. */
  delayMs?: number
  /** Overrides the worker's retry budget for this job. */
  attempts?: number
  /**
   * Stable id for the job. Enqueueing the same key twice is a no-op — the dedupe handle
   * for producers that may retry their own writes.
   */
  idempotencyKey?: string
}

/** What a worker's handler receives. */
export interface JobContext<T = unknown> {
  readonly payload: T
  readonly jobId: string
  readonly queue: string
  /** 1-based attempt number of this execution. */
  readonly attempt: number
  readonly correlation: Correlation | undefined
}

export interface WorkerOptions<Q extends AnyQueueDefinition = AnyQueueDefinition> {
  queue: Q
  handle(job: JobContext<QueuePayload<Q>>): unknown
  /** Jobs processed concurrently by this worker. Default 1. */
  concurrency?: number
  /** Retry policy: attempts + backoff between them. */
  retry?: RetryOptions
}

/**
 * Declares a worker with the payload type inferred from its queue — heterogeneous worker
 * lists (as in `QueuesModule.forRoot`) erase the generic, so this is where inference lives.
 */
export function defineWorker<Q extends AnyQueueDefinition>(
  worker: WorkerOptions<Q>,
): WorkerOptions {
  return worker as WorkerOptions
}

export interface JobQueueOptions {
  /** How often workers poll for due jobs, in milliseconds. */
  pollMs?: number
  /** Fallback retry policy for workers that do not declare their own. */
  retry?: RetryOptions
  logger?: Logger
}

/**
 * A persistent job queue over the same `Repository` contract the outbox and workflows use:
 * the memory store for tests, a database repository for jobs that must survive a restart.
 *
 * Semantics, stated honestly: **at-least-once**. A job is claimed by flipping its row to
 * `active`; a crash mid-execution leaves it `active`, and {@link recover} (called by
 * `QueuesModule` at startup) returns such jobs to `pending` for re-execution — so handlers
 * must be idempotent against their `jobId`. The claim is a read-then-update, which is safe
 * for the single-process deployments this store targets; running multiple polling replicas
 * against one store needs a store with atomic claims (e.g. `SELECT ... FOR UPDATE SKIP
 * LOCKED`) and is out of scope here.
 *
 * Failed jobs stay in the store with `status: "failed"` and their last error — the queue's
 * dead-letter surface. {@link retryFailed} re-arms them.
 */
export class JobQueue {
  readonly #store: Repository<JobRecord>
  readonly #logger: Logger | undefined
  readonly #pollMs: number
  readonly #fallbackRetry: RetryOptions | undefined
  readonly #queues = new Map<string, AnyQueueDefinition>()
  readonly #workers: WorkerOptions[] = []
  #timer: NodeJS.Timeout | undefined
  #active = 0
  #polling = false

  constructor(store: Repository<JobRecord>, options: JobQueueOptions = {}) {
    this.#store = store
    this.#logger = options.logger
    this.#pollMs = Math.max(5, options.pollMs ?? 100)
    this.#fallbackRetry = options.retry
  }

  registerQueue(definition: AnyQueueDefinition): void {
    this.#queues.set(definition.queueName, definition)
  }

  registerWorker<Q extends AnyQueueDefinition>(worker: WorkerOptions<Q>): void {
    this.registerQueue(worker.queue)
    this.#workers.push(worker as WorkerOptions)
  }

  /** Jobs currently executing. */
  get active(): number {
    return this.#active
  }

  /**
   * Persists a job. The payload is validated against the queue's contract here, so a
   * malformed job fails at the producer, not inside a worker at 3am.
   */
  async enqueue<Q extends AnyQueueDefinition>(
    queue: Q,
    payload: QueuePayload<Q>,
    options: EnqueueOptions = {},
  ): Promise<JobRecord> {
    const validated = queue.contract === undefined ? payload : queue.contract.parse(payload)
    const id = options.idempotencyKey ?? `job_${crypto.randomUUID()}`

    if (options.idempotencyKey !== undefined) {
      const existing = await this.#store.findById(id)
      if (existing !== undefined) return existing
    }

    const retry = resolveRetry(undefined, this.#fallbackRetry)
    const now = Date.now()
    return this.#store.create({
      id,
      queue: queue.queueName,
      payload: validated,
      status: "pending",
      attempts: 0,
      maxAttempts: options.attempts ?? retry.attempts,
      runAt: new Date(now + (options.delayMs ?? 0)).toISOString(),
      lastError: null,
      correlation: ambientCorrelation(),
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    } as JobRecord)
  }

  /** Starts the polling workers. Idempotent. */
  start(): void {
    if (this.#timer !== undefined || this.#workers.length === 0) return
    this.#timer = setInterval(() => {
      if (this.#polling) return
      this.#polling = true
      void this.#poll()
        .catch((error: unknown) => {
          this.#logger?.error("Job poll pass failed", {
            error: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(() => {
          this.#polling = false
        })
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  /** Stops polling and waits for in-flight jobs to finish. */
  async stop(): Promise<void> {
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
    while (this.#active > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.stop()
  }

  /**
   * Runs one poll pass across every worker and waits for the jobs it claimed.
   * Exposed for tests and for deployments that schedule their own passes.
   */
  async drainOnce(): Promise<number> {
    return this.#poll()
  }

  /** Returns crashed `active` jobs to `pending`. Called by the module at startup. */
  async recover(): Promise<number> {
    const stuck = await this.#store.findMany({ status: "active" })
    for (const job of stuck) {
      await this.#store.update(job.id, {
        status: "pending",
        updatedAt: new Date().toISOString(),
      })
    }
    return stuck.length
  }

  /** Re-arms failed jobs — all of them, or one queue's — with a fresh retry budget. */
  async retryFailed(queue?: string): Promise<number> {
    const criteria: Record<string, unknown> = { status: "failed" }
    if (queue !== undefined) criteria["queue"] = queue
    const failed = await this.#store.findMany(criteria)
    for (const job of failed) {
      await this.#store.update(job.id, {
        status: "pending",
        attempts: 0,
        lastError: null,
        runAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
    }
    return failed.length
  }

  async #poll(): Promise<number> {
    let claimed = 0
    const executions: Promise<void>[] = []

    for (const worker of this.#workers) {
      const capacity = (worker.concurrency ?? 1) - this.#activeFor(worker.queue.queueName)
      if (capacity <= 0) continue

      const due = (await this.#store.findMany({ queue: worker.queue.queueName, status: "pending" }))
        .filter((job) => job.runAt <= new Date().toISOString())
        .sort((a, b) => a.runAt.localeCompare(b.runAt))
        .slice(0, capacity)

      for (const job of due) {
        claimed += 1
        executions.push(this.#execute(worker, job))
      }
    }

    await Promise.all(executions)
    return claimed
  }

  #activePerQueue = new Map<string, number>()

  #activeFor(queue: string): number {
    return this.#activePerQueue.get(queue) ?? 0
  }

  async #execute(worker: WorkerOptions, job: JobRecord): Promise<void> {
    const attempt = job.attempts + 1
    this.#active += 1
    this.#activePerQueue.set(job.queue, this.#activeFor(job.queue) + 1)

    try {
      await this.#store.update(job.id, {
        status: "active",
        attempts: attempt,
        updatedAt: new Date().toISOString(),
      })

      try {
        await worker.handle({
          payload: job.payload as never,
          jobId: job.id,
          queue: job.queue,
          attempt,
          correlation: job.correlation ?? undefined,
        })
        await this.#store.update(job.id, {
          status: "completed",
          updatedAt: new Date().toISOString(),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const retry = resolveRetry(worker.retry, this.#fallbackRetry)
        const budget = Math.max(job.maxAttempts, 0) || retry.attempts

        if (attempt < budget) {
          await this.#store.update(job.id, {
            status: "pending",
            lastError: message,
            runAt: new Date(Date.now() + retry.delayMs(attempt)).toISOString(),
            updatedAt: new Date().toISOString(),
          })
        } else {
          this.#logger?.error("Job failed past its retry budget", {
            jobId: job.id,
            queue: job.queue,
            attempts: attempt,
            error: message,
          })
          await this.#store.update(job.id, {
            status: "failed",
            lastError: message,
            updatedAt: new Date().toISOString(),
          })
        }
      }
    } finally {
      this.#active -= 1
      this.#activePerQueue.set(job.queue, this.#activeFor(job.queue) - 1)
    }
  }
}

function ambientCorrelation(): Correlation | null {
  const context = currentContext()
  if (context === undefined) return null
  return { requestId: context.requestId, traceId: context.traceId, spanId: context.spanId }
}
