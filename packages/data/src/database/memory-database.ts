import type { Logger } from "@latticejs/core"
import { TransactionReadOnly, TransactionSettled, UniqueViolation } from "./errors.js"
import { runTransaction, type TransactionDriver } from "./transaction.js"
import type {
  Database,
  QueryResult,
  Repository,
  Statement,
  Transaction,
  TransactionOptions,
} from "./types.js"

/** A row with an identifier. */
export interface Row {
  id: string
  [key: string]: unknown
}

type Tables = Map<string, Map<string, Row>>

function cloneRow<R extends Row>(row: R): R {
  try {
    return structuredClone(row)
  } catch {
    return { ...row }
  }
}

function snapshot(tables: Tables): Tables {
  const copy: Tables = new Map()
  for (const [name, rows] of tables) {
    copy.set(name, new Map([...rows].map(([id, row]) => [id, cloneRow(row)])))
  }
  return copy
}

/**
 * An in-process database with real transaction and savepoint semantics.
 *
 * Not a toy: commits, rollbacks and nested savepoints behave the way a driver's do, which is
 * what lets a service's transactional logic be tested without a container. It is not a
 * substitute for the real thing in production and does not pretend to be — there is no
 * durability, no concurrency control and no SQL.
 */
export class MemoryDatabase implements Database {
  readonly name = "memory"
  #tables: Tables = new Map()
  readonly #logger: Logger | undefined
  #sequence = 0
  #chain: Promise<unknown> = Promise.resolve()

  constructor(options: { logger?: Logger } = {}) {
    this.#logger = options.logger
  }

  async query<T>(_statement: Statement): Promise<QueryResult<T>> {
    return { rows: [], rowCount: 0 }
  }

  /**
   * Runs `fn` in a transaction, committing on return and rolling back on throw.
   *
   * Transactions are serialized, the way SQLite serializes writers: a second call waits for
   * the first to settle. Interleaved snapshot commits would otherwise let the last committer
   * silently erase everything the first one wrote.
   */
  async transaction<T>(
    fn: (tx: Transaction) => Promise<T>,
    options: TransactionOptions = {},
  ): Promise<T> {
    const execute = (): Promise<T> => this.#transact(fn, options)
    const chained = this.#chain.then(execute, execute)
    this.#chain = chained.then(
      () => undefined,
      () => undefined,
    )
    return chained
  }

  async #transact<T>(
    fn: (tx: Transaction) => Promise<T>,
    options: TransactionOptions = {},
  ): Promise<T> {
    const savepoints = new Map<string, Tables>()
    let working: Tables = snapshot(this.#tables)

    const driver: TransactionDriver = {
      begin: async () => undefined,
      commit: async () => {
        this.#tables = working
      },
      rollback: async () => {
        working = snapshot(this.#tables)
      },
      savepoint: async (name) => {
        savepoints.set(name, snapshot(working))
      },
      releaseSavepoint: async (name) => {
        savepoints.delete(name)
      },
      rollbackTo: async (name) => {
        const saved = savepoints.get(name)
        if (saved !== undefined) working = saved
        savepoints.delete(name)
      },
      execute: async <R>() => ({ rows: [] as readonly R[], rowCount: 0 }),
      release: () => savepoints.clear(),
      attach: (transaction) => {
        Object.defineProperty(transaction, TABLES, {
          value: () => working,
          enumerable: false,
          configurable: true,
        })
      },
    }

    return runTransaction(driver, fn, {
      ...options,
      ...(this.#logger === undefined ? {} : { logger: this.#logger }),
    })
  }

  async ping(): Promise<boolean> {
    return true
  }

  async close(): Promise<void> {
    this.#tables.clear()
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.close()
  }

  /** Reports whether the database is reachable. Contributes to the readiness probe. */
  async onHealthCheck(): Promise<boolean> {
    return this.ping()
  }

  /** A repository over one table. */
  repository<T extends Row>(table: string): Repository<T> {
    return new MemoryRepository<T>(this, table)
  }

  /** Seeds rows directly, for test fixtures. */
  seed<T extends Row>(table: string, rows: readonly T[]): void {
    const target = this.#table(this.#tables, table)
    for (const row of rows) target.set(row.id, cloneRow(row))
  }

  /** Every row in a table, for assertions. */
  rows<T extends Row>(table: string): readonly T[] {
    return [...this.#table(this.#tables, table).values()].map((row) => cloneRow(row) as T)
  }

  /** Internal: the table map a repository call should read and write. */
  tablesFor(tx: Transaction | undefined): Tables {
    const accessor = (tx as unknown as Record<symbol, (() => Tables) | undefined>)?.[TABLES]
    return accessor === undefined ? this.#tables : accessor()
  }

  /**
   * Internal: allocates the next surrogate id.
   *
   * Ids consumed by a transaction that later rolls back are not reused, matching how a real
   * sequence behaves.
   */
  nextId(): string {
    this.#sequence += 1
    return `${this.#sequence}`
  }

  #table(tables: Tables, name: string): Map<string, Row> {
    const existing = tables.get(name)
    if (existing !== undefined) return existing
    const created = new Map<string, Row>()
    tables.set(name, created)
    return created
  }
}

const TABLES: unique symbol = Symbol.for("latticejs.data.memory-tables")

/** A repository backed by {@link MemoryDatabase}. */
export class MemoryRepository<T extends Row> implements Repository<T> {
  readonly #database: MemoryDatabase
  readonly #table: string

  constructor(database: MemoryDatabase, table: string) {
    this.#database = database
    this.#table = table
  }

  async findById(id: string, tx?: Transaction): Promise<T | undefined> {
    if (tx?.settled === true) throw new TransactionSettled(tx.id, "read")
    const row = this.#rows(tx).get(id)
    return row === undefined ? undefined : (cloneRow(row) as T)
  }

  async findMany(
    criteria: Readonly<Record<string, unknown>> = {},
    tx?: Transaction,
  ): Promise<readonly T[]> {
    if (tx?.settled === true) throw new TransactionSettled(tx.id, "read")
    return [...this.#rows(tx).values()]
      .filter((row) => matches(row, criteria))
      .map((row) => cloneRow(row) as T)
  }

  async create(input: Omit<T, "id">, tx?: Transaction): Promise<T> {
    this.#assertWritable(tx, "create")
    const rows = this.#rows(tx)
    const candidate = input as Partial<Row>
    const id = typeof candidate.id === "string" ? candidate.id : this.#database.nextId()

    if (rows.has(id)) throw new UniqueViolation(`${this.#table} ${id} already exists.`)

    const row = cloneRow({ ...(input as Record<string, unknown>), id } as Row)
    rows.set(id, row)
    return cloneRow(row) as T
  }

  async update(id: string, patch: Partial<T>, tx?: Transaction): Promise<T | undefined> {
    this.#assertWritable(tx, "update")
    const rows = this.#rows(tx)
    const existing = rows.get(id)
    if (existing === undefined) return undefined

    const updated = cloneRow({ ...existing, ...(patch as Record<string, unknown>), id } as Row)
    rows.set(id, updated)
    return cloneRow(updated) as T
  }

  async delete(id: string, tx?: Transaction): Promise<boolean> {
    this.#assertWritable(tx, "delete")
    return this.#rows(tx).delete(id)
  }

  async count(criteria: Readonly<Record<string, unknown>> = {}, tx?: Transaction): Promise<number> {
    if (tx?.settled === true) throw new TransactionSettled(tx.id, "read")
    return [...this.#rows(tx).values()].filter((row) => matches(row, criteria)).length
  }

  #assertWritable(tx: Transaction | undefined, action: string): void {
    if (tx === undefined) return
    if (tx.settled) throw new TransactionSettled(tx.id, `${action} on ${this.#table}`)
    if (tx.readOnly) throw new TransactionReadOnly(tx.id, `${action} ${this.#table}`)
  }

  #rows(tx: Transaction | undefined): Map<string, Row> {
    const tables = this.#database.tablesFor(tx)
    const existing = tables.get(this.#table)
    if (existing !== undefined) return existing
    const created = new Map<string, Row>()
    tables.set(this.#table, created)
    return created
  }
}

function matches(row: Row, criteria: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(criteria).every(([key, value]) => row[key] === value)
}
