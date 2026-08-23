import { LatticeError, LatticeErrorCode } from "@latticejs/core"
import type { HttpContext } from "../context/http-context.js"

/**
 * Continues to the next stage.
 *
 * May return a plain value when everything downstream completed synchronously — `await
 * next()` handles both, and the non-promise path is what lets a fully-synchronous prefix of
 * the pipeline run without allocating promises.
 */
export type Next = () => Promise<unknown> | unknown

/**
 * One step in the request pipeline.
 *
 * A stage may do work before calling `next()`, after awaiting it, both, or neither — a stage
 * that never calls `next()` short-circuits everything after it, which is how `cors()` answers
 * a preflight and how `rateLimit()` rejects.
 */
export type Stage = (context: HttpContext, next: Next) => unknown | Promise<unknown>

/** The terminal step: the controller method or the functional handler. */
export type Handler = (context: HttpContext) => unknown | Promise<unknown>

/** A stage bundled with the name that identifies it in the graph and in traces. */
export interface NamedStage {
  readonly name: string
  readonly stage: Stage
}

/** Wraps a stage with the name used in graph output and error messages. */
export function named(name: string, stage: Stage): NamedStage {
  return { name, stage }
}

/**
 * Folds stages and a handler into a single function, once, at bootstrap.
 *
 * Composition is not repeated per request: a matched route already holds the composed
 * function, so dispatch is one call rather than a fold over an array.
 *
 * @throws {LatticeError} At request time, when a stage calls `next()` more than once — which
 * otherwise surfaces as a corrupted response that is very hard to trace back.
 */
export function compose(stages: readonly NamedStage[], handler: Handler): Handler {
  if (stages.length === 0) return handler

  return function run(context: HttpContext): unknown {
    let furthest = -1

    // Deliberately not an async function: a stage that skips synchronously (bodyParser on a
    // GET, say) then costs no promise and no microtask at this level.
    const dispatch = (index: number): unknown => {
      if (index <= furthest) {
        const culprit = stages[index - 1]?.name ?? "a stage"
        throw new LatticeError(
          LatticeErrorCode.INTERNAL,
          `The "${culprit}" stage called next() more than once.`,
          {
            location: culprit,
            fix: "Call next() exactly once per request, and await it rather than calling it again in a branch.",
          },
        )
      }

      furthest = index
      const entry = stages[index]
      if (entry === undefined) return handler(context)
      return entry.stage(context, () => dispatch(index + 1))
    }

    return dispatch(0)
  }
}
