import {
  type Correlation,
  createContext,
  currentContext,
  type Logger,
  runInContext,
} from "@latticejs/core"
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
  /** Per-job override; `0` defers to the worker's retry policy. */
  maxAttempts: number
  /** ISO instant before which the job must not run — enqueue delay and retry backoff. */
  runAt: string
  /** ISO instant after which an active job's lease is considered expired for recovery. */
  leaseExpiresAt?: string | null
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
  /** Visibility lease duration for claimed jobs, in milliseconds. Default 60_000. */
  leaseMs?: number
  /** Maximum time {@link JobQueue.stop} waits for in-flight jobs, in milliseconds. Default 30_000. */
  shutdownTimeoutMs?: number
  logger?: Logger
}

export interface RecoverOptions {
  /** When true, recovers all active jobs regardless of lease expiry. */
  force?: boolean
}

/**
 * A persistent job queue over the same `Repository` contract the outbox and workflows use:
 * the memory store for tests, a database repository for jobs that must survive a restart.
 *
 * Semantics, stated honestly: **at-least-once**. A job is claimed by flipping its row to
 * `active` with a visibility lease; a crash mid-execution leaves it `active`, and
 * {@link recover} (called by `QueuesModule` at startup) returns expired active jobs to
 * `pending` for re-execution — so handlers must be idempotent against their `jobId`.
 *
 * Failed jobs stay in the store with `status: "failed"` and their last error — the queue's
 * dead-letter surface. {@link retryFailed} re-arms them.
 */
export class JobQueue {
  readonly #store: Repository<JobRecord>
  readonly #logger: Logger | undefined
  readonly #pollMs: number
  readonly #leaseMs: number
  readonly #shutdownTimeoutMs: number
  readonly #fallbackRetry: RetryOptions | undefined
  readonly #queues = new Map<string, AnyQueueDefinition>()
  readonly #workers: WorkerOptions[] = []
  readonly #inFlight = new Set<Promise<void>>()
  readonly #activePerQueue = new Map<string, number>()
  #timer: NodeJS.Timeout | undefined
  #active = 0
  #polling = false

  constructor(store: Repository<JobRecord>, options: JobQueueOptions = {}) {
    this.#store = store
    this.#logger = options.logger
    this.#pollMs = Math.max(5, options.pollMs ?? 100)
    this.#leaseMs = Math.max(100, options.leaseMs ?? 60_000)
    this.#shutdownTimeoutMs = Math.max(0, options.shutdownTimeoutMs ?? 30_000)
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
    const id =
      options.idempotencyKey !== undefined
        ? `${queue.queueName}:${options.idempotencyKey}`
        : `job_${crypto.randomUUID()}`

    if (options.idempotencyKey !== undefined) {
      const existing = await this.#store.findById(id)
      if (existing !== undefined) return existing
    }

    const maxAttempts =
      options.attempts !== undefined && Number.isFinite(options.attempts)
        ? Math.max(1, Math.floor(options.attempts))
        : 0

    const now = Date.now()
    try {
      return await this.#store.create({
        id,
        queue: queue.queueName,
        payload: validated,
        status: "pending",
        attempts: 0,
        maxAttempts,
        runAt: new Date(now + (options.delayMs ?? 0)).toISOString(),
        leaseExpiresAt: null,
        lastError: null,
        correlation: ambientCorrelation(),
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      } as JobRecord)
    } catch (error) {
      if (options.idempotencyKey !== undefined && isDuplicateKeyError(error)) {
        const existing = await this.#store.findById(id)
        if (existing !== undefined) return existing
      }
      throw error
    }
  }

  /** Starts the polling workers. Idempotent. */
  start(): void {
    if (this.#timer !== undefined || this.#workers.length === 0) return
    this.#timer = setInterval(() => {
      if (this.#polling) return
      this.#polling = true
      void this.#poll(false)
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

  /** Stops polling and waits for in-flight jobs to finish, up to the drain timeout. */
  async stop(timeoutMs = this.#shutdownTimeoutMs): Promise<void> {
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
    if (this.#inFlight.size === 0) return

    const drain = Promise.allSettled([...this.#inFlight])
    if (timeoutMs <= 0) {
      await drain
      return
    }

    let timer: NodeJS.Timeout | undefined
    const timedOut = await Promise.race([
      drain.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs)
        timer.unref?.()
      }),
    ])
    if (timer !== undefined) clearTimeout(timer)
    if (timedOut) {
      this.#logger?.warn("JobQueue shutdown timed out with active jobs still running", {
        active: this.#active,
        timeoutMs,
      })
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
    return this.#poll(true)
  }

  /**
   * Returns crashed `active` jobs whose lease has expired (or all active jobs when `force: true`)
   * back to `pending`. Called by the module at startup.
   */
  async recover(options: RecoverOptions = {}): Promise<number> {
    const stuck = await this.#store.findMany({ status: "active" })
    const now = new Date().toISOString()
    let recovered = 0

    for (const job of stuck) {
      const leaseExpired =
        job.leaseExpiresAt === undefined || job.leaseExpiresAt === null || job.leaseExpiresAt <= now
      if (options.force !== true && !leaseExpired) continue

      await this.#store.update(job.id, {
        status: "pending",
        leaseExpiresAt: null,
        updatedAt: now,
      })
      recovered += 1
    }

    return recovered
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
        leaseExpiresAt: null,
        lastError: null,
        runAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
    }
    return failed.length
  }

  async #poll(waitForCompletion: boolean): Promise<number> {
    let claimed = 0
    const executions: Promise<void>[] = []

    for (const worker of this.#workers) {
      const capacity = (worker.concurrency ?? 1) - this.#activeFor(worker.queue.queueName)
      if (capacity <= 0) continue

      const now = new Date().toISOString()
      const due = (await this.#store.findMany({ queue: worker.queue.queueName, status: "pending" }))
        .filter((job) => job.runAt <= now)
        .sort((a, b) => a.runAt.localeCompare(b.runAt))
        .slice(0, capacity)

      for (const job of due) {
        const attempt = job.attempts + 1
        this.#active += 1
        this.#activePerQueue.set(job.queue, this.#activeFor(job.queue) + 1)

        try {
          await this.#store.update(job.id, {
            status: "active",
            attempts: attempt,
            leaseExpiresAt: new Date(Date.now() + this.#leaseMs).toISOString(),
            updatedAt: new Date().toISOString(),
          })
        } catch (error) {
          this.#active -= 1
          this.#activePerQueue.set(job.queue, this.#activeFor(job.queue) - 1)
          throw error
        }

        claimed += 1
        const execution = this.#runClaimed(worker, job, attempt)
        this.#inFlight.add(execution)
        const tracked = execution.finally(() => {
          this.#inFlight.delete(execution)
        })
        executions.push(tracked)
      }
    }

    if (waitForCompletion && executions.length > 0) {
      await Promise.all(executions)
    }

    return claimed
  }

  #activeFor(queue: string): number {
    return this.#activePerQueue.get(queue) ?? 0
  }

  async #runClaimed(worker: WorkerOptions, job: JobRecord, attempt: number): Promise<void> {
    try {
      let handlerError: unknown
      let failed = false

      try {
        await this.#withCorrelation(job, () =>
          worker.handle({
            payload: job.payload as never,
            jobId: job.id,
            queue: job.queue,
            attempt,
            correlation: job.correlation ?? undefined,
          }),
        )
      } catch (error) {
        failed = true
        handlerError = error
      }

      if (!failed) {
        try {
          await this.#store.update(job.id, {
            status: "completed",
            leaseExpiresAt: null,
            updatedAt: new Date().toISOString(),
          })
        } catch (storeError) {
          this.#logger?.error("Failed to mark job completed", {
            jobId: job.id,
            queue: job.queue,
            error: storeError instanceof Error ? storeError.message : String(storeError),
          })
        }
        return
      }

      const message = handlerError instanceof Error ? handlerError.message : String(handlerError)
      const retry = resolveRetry(worker.retry, this.#fallbackRetry)
      const budget = job.maxAttempts > 0 ? job.maxAttempts : retry.attempts

      if (attempt < budget) {
        await this.#store.update(job.id, {
          status: "pending",
          leaseExpiresAt: null,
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
          leaseExpiresAt: null,
          lastError: message,
          updatedAt: new Date().toISOString(),
        })
      }
    } finally {
      this.#active -= 1
      this.#activePerQueue.set(job.queue, this.#activeFor(job.queue) - 1)
    }
  }

  async #withCorrelation<T>(job: JobRecord, fn: () => Promise<T> | T): Promise<T> {
    if (job.correlation === null) return fn()
    const existing = currentContext()
    const context = createContext({
      container: existing?.container as never,
      scope: existing?.scope as never,
      logger: this.#logger ?? existing?.logger ?? FALLBACK_LOGGER,
      correlation: job.correlation,
    })
    return runInContext(context, () => fn())
  }
}

const FALLBACK_LOGGER = {
  child: () => FALLBACK_LOGGER,
} as unknown as Logger

function isDuplicateKeyError(error: unknown): boolean {
  return error instanceof Error && /already exists|duplicate|unique/i.test(error.message)
}

function ambientCorrelation(): Correlation | null {
  const context = currentContext()
  if (context === undefined) return null
  return { requestId: context.requestId, traceId: context.traceId, spanId: context.spanId }
}
