import type { Logger } from "@latticejs/core"
import { TransactionReadOnly, TransactionSettled } from "./errors.js"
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

  const build = (id: string, depth: number, settled: () => boolean): Transaction => ({
    id,
    depth,
    isolation,
    readOnly,
    get settled() {
      return settled()
    },

    async execute<R>(statement: Statement): Promise<QueryResult<R>> {
      if (settled()) throw settledError(id, "execute a statement")
      if (readOnly && isWrite(statement.text)) throw new TransactionReadOnly(id, statement.text)
      return driver.execute<R>(statement)
    },

    async nested<R>(nestedFn: (tx: Transaction) => Promise<R>): Promise<R> {
      if (settled()) throw settledError(id, "open a nested transaction")

      const name = `sp_${depth + 1}_${nextId().replace(/\W/g, "")}`
      await driver.savepoint(name)

      let nestedSettled = false
      const child = build(name, depth + 1, () => nestedSettled)
      driver.attach?.(child)

      try {
        const result = await nestedFn(child)
        await driver.releaseSavepoint(name)
        nestedSettled = true
        return result
      } catch (error) {
        await driver.rollbackTo(name)
        nestedSettled = true
        throw error
      }
    },

    onCommit(hook) {
      if (settled()) throw settledError(id, "register a commit hook")
      onCommit.push(hook)
    },

    onRollback(hook) {
      if (settled()) throw settledError(id, "register a rollback hook")
      onRollback.push(hook)
    },
  })

  const id = nextId()
  let settled = false
  const transaction = build(id, 0, () => settled)
  driver.attach?.(transaction)

  await driver.begin({ isolation, readOnly })

  try {
    const result = await fn(transaction)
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
    if (!settled) {
      try {
        await driver.rollback()
      } catch (rollbackError) {
        options.logger?.error("Rollback failed", {
          transaction: id,
          error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
        })
      }
      settled = true

      for (const hook of onRollback) {
        try {
          await hook(error)
        } catch (hookError) {
          options.logger?.error("Rollback hook failed", {
            transaction: id,
            error: hookError instanceof Error ? hookError.message : String(hookError),
          })
        }
      }
    }

    throw error
  } finally {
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
