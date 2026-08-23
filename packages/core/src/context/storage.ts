import { AsyncLocalStorage } from "node:async_hooks"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import type { Context } from "./context.js"

const storage = new AsyncLocalStorage<Context>()

/**
 * Runs `fn` with `context` as the ambient context.
 *
 * Everything awaited inside — including code in other packages — sees the same context
 * through {@link currentContext}, which is how correlation ids reach log lines that never
 * received the context explicitly.
 */
export function runInContext<T>(context: Context, fn: () => T): T {
  return storage.run(context, fn)
}

/** Returns the ambient context, or `undefined` outside a unit of work. */
export function currentContext(): Context | undefined {
  return storage.getStore()
}

/**
 * Returns the ambient context.
 *
 * @throws {LatticeError} When called outside a request, event handler or workflow step.
 */
export function requireContext(): Context {
  const context = storage.getStore()
  if (context === undefined) {
    throw new LatticeError(LatticeErrorCode.CONTEXT_UNAVAILABLE, "No ambient context is active.", {
      fix: "Pass the context explicitly, or call this from inside a request handler, event handler or workflow step. Background timers started at boot have no context — create one with createContext().",
    })
  }
  return context
}
