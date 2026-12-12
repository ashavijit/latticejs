import type { Logger } from "@latticejs/core"
import { DatabaseError, TransactionReadOnly, TransactionSettled } from "./errors.js"
import type {
  IsolationLevel,
  QueryResult,
  Statement,
  Transaction,
  TransactionOptions,
} from "./types.js"

/** What a driver must provide for the shared transaction machinery to work. */
export interface TransactionDriver {
  begin(options: Required<Pick<TransactionOptions, "isolation" | "readOnly">>): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  savepoint(name: string): Promise<void>
  releaseSavepoint(name: string): Promise<void>
  rollbackTo(name: string): Promise<void>
  execute<T>(statement: Statement): Promise<QueryResult<T>>
  release(): void
  /**
   * Decorates a transaction the moment it is built, root or nested.
   *
   * A driver that carries per-transaction state on the object itself must implement this, or
   * a nested transaction will silently act on the wrong state.
   */
  attach?(transaction: Transaction): void
}

export interface RunTransactionOptions extends TransactionOptions {
  logger?: Logger
  /** Supplies transaction ids. Injected so tests can make them deterministic. */
  nextId?: () => string
}

let counter = 0

/**
 * Runs a unit of work against a driver, with savepoints for nesting.
 *
 * Shared by every database adapter so commit-and-rollback semantics — including hook
 * ordering, nested rollback and the "already settled" guard — are implemented once rather
 * than once per driver, where they would drift.
 *
 * Commit hooks run *after* the commit succeeds. A hook that throws is logged, not
 * propagated: the transaction is already durable, and rethrowing would tell the caller their
 * write failed when it did not.
 */
export async function runTransaction<T>(
  driver: TransactionDriver,
  fn: (tx: Transaction) => Promise<T>,
  options: RunTransactionOptions = {},
): Promise<T> {
  const isolation: IsolationLevel = options.isolation ?? "read-committed"
  const readOnly = options.readOnly ?? false
  const nextId =
    options.nextId ??
    (() => {
      counter += 1
      return `tx_${counter.toString(36)}`
    })

  const onCommit: (() => void | Promise<void>)[] = []
  const onRollback: ((error: unknown) => void | Promise<void>)[] = []
  const timeoutMs = options.timeoutMs
  const deadline = timeoutMs !== undefined && timeoutMs > 0 ? Date.now() + timeoutMs : undefined

  const checkTimeout = (txId: string): void => {
    if (deadline !== undefined && Date.now() >= deadline) {
      throw new DatabaseError(`Transaction ${txId} timed out after ${timeoutMs}ms.`, {
        details: { transaction: txId, timeoutMs },
      })
    }
  }

  const runRollbackHooks = async (
    txId: string,
    hooks: readonly ((error: unknown) => void | Promise<void>)[],
    cause: unknown,
  ): Promise<void> => {
    for (const hook of hooks) {
      try {
        await hook(cause)
      } catch (hookError) {
        options.logger?.error("Rollback hook failed", {
          transaction: txId,
          error: hookError instanceof Error ? hookError.message : String(hookError),
        })
      }
    }
  }

  const build = (
    id: string,
    depth: number,
    settled: () => boolean,
    commitHooks: (() => void | Promise<void>)[],
    rollbackHooks: ((error: unknown) => void | Promise<void>)[],
  ): Transaction => ({
    id,
    depth,
    isolation,
    readOnly,
    get settled() {
      return settled()
    },

    async execute<R>(statement: Statement): Promise<QueryResult<R>> {
      if (settled()) throw settledError(id, "execute a statement")
      checkTimeout(id)
      if (readOnly && isWrite(statement.text)) throw new TransactionReadOnly(id, statement.text)
      return driver.execute<R>(statement)
    },

    async nested<R>(nestedFn: (tx: Transaction) => Promise<R>): Promise<R> {
      if (settled()) throw settledError(id, "open a nested transaction")
      checkTimeout(id)

      const name = `sp_${depth + 1}_${nextId().replace(/\W/g, "")}`
      await driver.savepoint(name)

      let nestedSettled = false
      const childCommit: (() => void | Promise<void>)[] = []
      const childRollback: ((error: unknown) => void | Promise<void>)[] = []
      const child = build(
        name,
        depth + 1,
        () => settled() || nestedSettled,
        childCommit,
        childRollback,
      )
      driver.attach?.(child)

      try {
        const result = await nestedFn(child)
        await driver.releaseSavepoint(name)
        commitHooks.push(...childCommit)
        rollbackHooks.push(...childRollback)
        return result
      } catch (error) {
        await driver.rollbackTo(name)
        await runRollbackHooks(name, childRollback, error)
        throw error
      } finally {
        nestedSettled = true
      }
    },

    onCommit(hook) {
      if (settled()) throw settledError(id, "register a commit hook")
      commitHooks.push(hook)
    },

    onRollback(hook) {
      if (settled()) throw settledError(id, "register a rollback hook")
      rollbackHooks.push(hook)
    },
  })

  const id = nextId()
  let settled = false
  let begun = false
  let timer: NodeJS.Timeout | undefined
  const transaction = build(id, 0, () => settled, onCommit, onRollback)
  driver.attach?.(transaction)

  try {
    await driver.begin({ isolation, readOnly })
    begun = true

    const run = fn(transaction)
    const result =
      timeoutMs !== undefined && timeoutMs > 0
        ? await Promise.race([
            run,
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => {
                reject(
                  new DatabaseError(`Transaction ${id} timed out after ${timeoutMs}ms.`, {
                    details: { transaction: id, timeoutMs },
                  }),
                )
              }, timeoutMs)
              timer.unref?.()
            }),
          ])
        : await run

    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }

    await driver.commit()
    settled = true

    for (const hook of onCommit) {
      try {
        await hook()
      } catch (error) {
        options.logger?.error("Commit hook failed after the transaction committed", {
          transaction: id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    return result
  } catch (error) {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }

    if (begun && !settled) {
      try {
        await driver.rollback()
      } catch (rollbackError) {
        options.logger?.error("Rollback failed", {
          transaction: id,
          error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
        })
      }
      settled = true

      await runRollbackHooks(id, onRollback, error)
    }

    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    driver.release()
  }
}

const WRITE = /^\s*(insert|update|delete|merge|truncate|drop|alter|create)\b/i

function isWrite(text: string): boolean {
  return WRITE.test(text)
}

function settledError(id: string, action: string): TransactionSettled {
  return new TransactionSettled(id, action)
}
