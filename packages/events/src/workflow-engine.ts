import {
  type Correlation,
  createContext,
  currentContext,
  type Logger,
  runInContext,
} from "@latticejs/core"
import type { Repository, Row } from "@latticejs/data"
import { type RetryOptions, resolveRetry } from "./retry.js"
import type { StepDefinition, WorkflowDefinition, WorkflowStepArgs } from "./workflow.js"

export type WorkflowRunStatus = "running" | "completed" | "compensating" | "compensated" | "failed"
export type StepAttemptStatus = "idle" | "running" | "failed"

/** One workflow run, as persisted. Every transition is written before it is acted on. */
export interface WorkflowRunRecord extends Row {
  id: string
  workflowName: string
  status: WorkflowRunStatus
  input: unknown
  /** Completed step results, keyed by step name. */
  results: Record<string, unknown>
  /** Index of the next step to run — or, while compensating, of the next to compensate plus one. */
  currentStep: number
  /** Attempts already spent on the current step, so a resumed run keeps its retry budget. */
  attempts: number
  /** Whether the recorded attempt was in-flight when interrupted or confirmed failed. */
  attemptStatus?: StepAttemptStatus
  /** Errors recorded during compensation, persisted so a crash mid-unwind cannot erase them. */
  compensationErrors?: readonly { readonly step: string; readonly message: string }[]
  error: string | null
  correlation: Correlation | null
  startedAt: string
  updatedAt: string
}

/** Raised when a run fails past its retries. Carries the full post-mortem. */
export class WorkflowFailed extends Error {
  readonly runId: string
  readonly workflowName: string
  /** The step whose failure ended the run. */
  readonly step: string
  /** True when every compensation ran cleanly; false leaves the run in status "failed". */
  readonly compensated: boolean
  readonly compensationErrors: readonly { step: string; message: string }[]

  constructor(
    record: WorkflowRunRecord,
    step: string,
    cause: unknown,
    compensationErrors: readonly { step: string; message: string }[],
  ) {
    super(
      `Workflow "${record.workflowName}" run ${record.id} failed at step "${step}": ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    )
    this.name = "WorkflowFailed"
    this.runId = record.id
    this.workflowName = record.workflowName
    this.step = step
    this.compensated = compensationErrors.length === 0
    this.compensationErrors = compensationErrors
  }
}

export interface WorkflowEngineOptions {
  /** Fallback retry policy for steps that do not declare their own. */
  retry?: RetryOptions
  logger?: Logger
}

export interface StartOptions {
  /** Supply the run id — the idempotency handle for "start exactly once" callers. */
  runId?: string
  correlation?: Correlation
}

/**
 * Drives {@link WorkflowDefinition}s with durable state and saga compensation.
 *
 * Every transition — step attempts, step results, status changes — is persisted through the
 * store *before* the engine acts on it, which is what makes {@link resume} honest: after a
 * crash, a run continues from its recorded step with its recorded retry budget, and a run
 * that died mid-compensation finishes compensating. The store is the same `Repository`
 * contract the Outbox uses, so the memory database works for tests and the Postgres adapter
 * for production.
 *
 * Delivery semantics per step: **at-least-once**. A crash after a step's work but before
 * its result is persisted re-runs that step on resume — steps use `runId` to be idempotent.
 */
export class WorkflowEngine {
  readonly #store: Repository<WorkflowRunRecord>
  readonly #definitions = new Map<string, WorkflowDefinition<never>>()
  readonly #retry: RetryOptions | undefined
  readonly #logger: Logger | undefined

  constructor(store: Repository<WorkflowRunRecord>, options: WorkflowEngineOptions = {}) {
    this.#store = store
    this.#retry = options.retry
    this.#logger = options.logger
  }

  register(definition: WorkflowDefinition<never>): void {
    const existing = this.#definitions.get(definition.workflowName)
    if (existing !== undefined && existing !== definition) {
      throw new Error(`Workflow "${definition.workflowName}" is already registered.`)
    }
    this.#definitions.set(definition.workflowName, definition)
  }

  definition(name: string): WorkflowDefinition<never> | undefined {
    return this.#definitions.get(name)
  }

  get workflows(): readonly WorkflowDefinition<never>[] {
    return [...this.#definitions.values()]
  }

  /**
   * Starts a run and drives it to a terminal state.
   *
   * Resolves with the completed record; throws {@link WorkflowFailed} when a step fails
   * past its retries (after compensation has run).
   */
  async start<In>(
    definition: WorkflowDefinition<In> | string,
    input: In,
    options: StartOptions = {},
  ): Promise<WorkflowRunRecord> {
    const resolved = typeof definition === "string" ? this.#definitions.get(definition) : definition
    if (resolved === undefined) {
      throw new Error(`Workflow "${String(definition)}" is not registered.`)
    }

    const now = new Date().toISOString()
    const record = await this.#store.create({
      id: options.runId ?? `run_${crypto.randomUUID()}`,
      workflowName: resolved.workflowName,
      status: "running",
      input,
      results: {},
      currentStep: 0,
      attempts: 0,
      attemptStatus: "idle",
      compensationErrors: [],
      error: null,
      correlation: options.correlation ?? null,
      startedAt: now,
      updatedAt: now,
    } as WorkflowRunRecord)

    return this.#drive(resolved as WorkflowDefinition<never>, record)
  }

  /**
   * Picks up runs interrupted by a crash or restart and drives each to a terminal state.
   *
   * Returns how many were resumed. A run whose definition is no longer registered is left
   * untouched and logged; individual failures do not stop the sweep — a failed run has
   * already recorded its own outcome.
   */
  async resume(): Promise<number> {
    const interrupted = [
      ...(await this.#store.findMany({ status: "running" })),
      ...(await this.#store.findMany({ status: "compensating" })),
    ]

    let resumed = 0
    for (const record of interrupted) {
      const definition = this.#definitions.get(record.workflowName)
      if (definition === undefined) {
        this.#logger?.warn("Interrupted run references an unregistered workflow", {
          runId: record.id,
          workflow: record.workflowName,
        })
        continue
      }

      resumed += 1
      try {
        if (record.status === "compensating") {
          await this.#compensate(definition, record, record.error ?? "resumed compensation")
        } else {
          await this.#drive(definition, record)
        }
      } catch (error) {
        if (!(error instanceof WorkflowFailed)) throw error
      }
    }

    return resumed
  }

  async #drive(
    definition: WorkflowDefinition<never>,
    initial: WorkflowRunRecord,
  ): Promise<WorkflowRunRecord> {
    let record = initial
    for (let index = record.currentStep; index < definition.steps.length; index += 1) {
      const step = definition.steps[index] as StepDefinition<never>
      const retry = resolveRetry(step.retry, this.#retry)

      let failure: unknown
      let succeeded = false

      const startAttempt =
        record.attemptStatus === "running" && record.attempts > 0
          ? record.attempts
          : record.attempts + 1

      for (let attempt = startAttempt; attempt <= retry.attempts; attempt += 1) {
        record = await this.#patch(record, { attempts: attempt, attemptStatus: "running" })

        try {
          const value = await this.#withCorrelation(record, () => step.run(this.#args(record)))
          record = await this.#patch(record, {
            results: { ...record.results, [step.name]: value ?? null },
            currentStep: index + 1,
            attempts: 0,
            attemptStatus: "idle",
          })
          succeeded = true
          break
        } catch (error) {
          failure = error
          record = await this.#patch(record, { attemptStatus: "failed" })
          this.#logger?.warn("Workflow step attempt failed", {
            runId: record.id,
            workflow: record.workflowName,
            step: step.name,
            attempt,
            error: error instanceof Error ? error.message : String(error),
          })
          if (attempt < retry.attempts) {
            await sleep(retry.delayMs(attempt))
          }
        }
      }

      if (!succeeded) {
        const message = failure instanceof Error ? failure.message : String(failure)
        record = await this.#patch(record, { status: "compensating", error: message })
        const compensationErrors = await this.#compensate(definition, record, message)
        throw new WorkflowFailed(record, step.name, failure, compensationErrors)
      }
    }

    return this.#patch(record, { status: "completed" })
  }

  /**
   * Unwinds completed steps in reverse.
   *
   * `currentStep` is decremented after each successful compensation, so a crash here
   * resumes with exactly the steps still owed. A compensation that itself throws is
   * recorded and skipped — the run ends "failed" instead of "compensated", flagging that
   * manual intervention is owed.
   */
  async #compensate(
    definition: WorkflowDefinition<never>,
    initial: WorkflowRunRecord,
    reason: string,
  ): Promise<readonly { step: string; message: string }[]> {
    const errors: { step: string; message: string }[] = [...(initial.compensationErrors ?? [])]
    let record = initial

    for (let index = record.currentStep - 1; index >= 0; index -= 1) {
      const step = definition.steps[index] as StepDefinition<never>

      try {
        await this.#withCorrelation(record, () => step.compensate?.(this.#args(record)))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push({ step: step.name, message })
        this.#logger?.error("Workflow compensation failed", {
          runId: record.id,
          workflow: record.workflowName,
          step: step.name,
          error: message,
        })
      }

      record = await this.#patch(record, {
        currentStep: index,
        compensationErrors: [...errors],
      })
    }

    await this.#patch(record, {
      status: errors.length === 0 ? "compensated" : "failed",
      error: reason,
      compensationErrors: [...errors],
    })

    return errors
  }

  async #withCorrelation<T>(record: WorkflowRunRecord, fn: () => Promise<T> | T): Promise<T> {
    if (record.correlation === null) return fn()
    const existing = currentContext()
    const context = createContext({
      container: existing?.container as never,
      scope: existing?.scope as never,
      logger: this.#logger ?? existing?.logger ?? FALLBACK_LOGGER,
      correlation: record.correlation,
    })
    return runInContext(context, () => fn())
  }

  #args(record: WorkflowRunRecord): WorkflowStepArgs<never> {
    return {
      input: record.input as never,
      results: record.results,
      runId: record.id,
      workflowName: record.workflowName,
    }
  }

  async #patch(
    record: WorkflowRunRecord,
    patch: Partial<WorkflowRunRecord>,
  ): Promise<WorkflowRunRecord> {
    const updated = await this.#store.update(record.id, {
      ...patch,
      updatedAt: new Date().toISOString(),
    })
    return updated ?? { ...record, ...patch }
  }
}

const FALLBACK_LOGGER = {
  child: () => FALLBACK_LOGGER,
} as unknown as Logger

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}
