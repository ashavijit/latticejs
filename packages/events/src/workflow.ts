import type { AnyEventDefinition } from "./event.js"
import type { RetryOptions } from "./retry.js"

/** What a step's `run` and `compensate` receive. */
export interface WorkflowStepArgs<In = unknown> {
  /** The input the run was started with — the trigger event's payload for triggered runs. */
  readonly input: In
  /** Results of every step completed so far, keyed by step name. */
  readonly results: Readonly<Record<string, unknown>>
  /** The durable id of this run — the idempotency key for anything a step writes. */
  readonly runId: string
  readonly workflowName: string
}

/**
 * One step of a workflow.
 *
 * `run` does the work; its return value is persisted under the step's name and visible to
 * every later step. `compensate` undoes it when a *later* step fails — the saga pattern —
 * and must tolerate being called more than once: a crash mid-compensation replays it.
 */
export interface StepDefinition<In = unknown> {
  readonly name: string
  /** Per-step retry policy; falls back to the engine's, then the package default. */
  readonly retry?: RetryOptions
  run(step: WorkflowStepArgs<In>): unknown
  compensate?(step: WorkflowStepArgs<In>): unknown
}

export interface WorkflowDefinitionOptions<In> {
  /** Unique name; becomes `workflow:<name>` in the graph. */
  name: string
  /** An event that starts a run automatically, with the event payload as input. */
  trigger?: AnyEventDefinition | string
  steps: readonly StepDefinition<In>[]
}

export interface WorkflowDefinition<In = unknown> {
  readonly workflowName: string
  /** Event name that triggers a run, or undefined for manual starts only. */
  readonly trigger: string | undefined
  readonly steps: readonly StepDefinition<In>[]
}

/**
 * Declares a durable, compensating workflow.
 *
 * Steps run in order. When one fails past its retries, the completed steps' `compensate`
 * hooks run in reverse — and every transition is persisted first, so a crashed process
 * resumes exactly where it stopped. Steps must be idempotent against re-execution of the
 * attempt that was interrupted; `runId` is the key to make them so.
 *
 * @example
 * ```ts
 * const ProvisionTenant = defineWorkflow({
 *   name: "provision-tenant",
 *   trigger: TenantSignedUp,
 *   steps: [
 *     {
 *       name: "create-schema",
 *       run: ({ input }) => schemas.create(input.tenantId),
 *       compensate: ({ input }) => schemas.drop(input.tenantId),
 *     },
 *     {
 *       name: "send-welcome",
 *       retry: { attempts: 5 },
 *       run: ({ input }) => mailer.welcome(input.email),
 *     },
 *   ],
 * })
 * ```
 */
export function defineWorkflow<In = unknown>(
  options: WorkflowDefinitionOptions<In>,
): WorkflowDefinition<In> {
  if (options.name.length === 0) {
    throw new Error("defineWorkflow() requires a non-empty name.")
  }
  if (options.steps.length === 0) {
    throw new Error(`Workflow "${options.name}" declares no steps.`)
  }

  const seen = new Set<string>()
  for (const step of options.steps) {
    if (step.name.length === 0) {
      throw new Error(`Workflow "${options.name}" has a step with an empty name.`)
    }
    if (seen.has(step.name)) {
      throw new Error(`Workflow "${options.name}" declares step "${step.name}" twice.`)
    }
    seen.add(step.name)
  }

  return Object.freeze({
    workflowName: options.name,
    trigger: typeof options.trigger === "string" ? options.trigger : options.trigger?.eventName,
    steps: Object.freeze([...options.steps]),
  })
}
