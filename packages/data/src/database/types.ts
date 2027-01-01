import { type Token, token } from "latticejs-core"

/** Isolation the caller asks the database for. */
export type IsolationLevel =
  | "read-uncommitted"
  | "read-committed"
  | "repeatable-read"
  | "serializable"

export interface TransactionOptions {
  isolation?: IsolationLevel
  /** Refuse writes. Lets a driver route the work to a replica. */
  readOnly?: boolean
  /** Abort after this many milliseconds. */
  timeoutMs?: number
}

/**
 * A unit of work.
 *
 * Handed to the callback of {@link Database.transaction}. Passing it to a repository is what
 * enrolls that repository's statements in the same transaction — there is no ambient
 * "current transaction" to forget about, because an implicit one is how writes end up
 * committed outside the transaction that was supposed to contain them.
 */
export interface Transaction {
  /** Stable id, surfaced in logs and traces. */
  readonly id: string
  /** Nesting depth. `0` is the outermost transaction. */
  readonly depth: number
  readonly isolation: IsolationLevel
  readonly readOnly: boolean
  /** Whether the transaction has committed or rolled back. */
  readonly settled: boolean

  /** Runs a statement inside this transaction. */
  execute<T>(statement: Statement): Promise<QueryResult<T>>

  /**
   * Runs `fn` in a nested transaction, implemented with a savepoint.
   *
   * A nested rollback undoes only its own work; the outer transaction continues.
   */
  nested<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>

  /**
   * Registers work to run after the transaction commits.
   *
   * The place to put side effects that must not happen if the transaction rolls back —
   * publishing an event, sending an email, enqueuing a job.
   */
  onCommit(hook: () => void | Promise<void>): void

  /** Registers work to run if the transaction rolls back. */
  onRollback(hook: (error: unknown) => void | Promise<void>): void
}

/** A statement and its parameters. Parameters are always bound, never interpolated. */
export interface Statement {
  readonly text: string
  readonly params?: readonly unknown[]
}

export interface QueryResult<T = unknown> {
  readonly rows: readonly T[]
  /** Rows affected by a write, when the driver reports it. */
  readonly rowCount: number
}

/**
 * A database connection pool.
 *
 * Deliberately thin. LatticeJS does not ship an ORM and does not intend to: mapping rows to
 * objects is a solved problem with several good answers, and picking one for everybody is how
 * a framework becomes something you fight. What the framework does own is the transaction
 * boundary, because that is what has to interact with the request lifecycle, the outbox and
 * the tenant scope.
 */
export interface Database {
  readonly name: string
  /** Runs a statement outside any transaction. */
  query<T>(statement: Statement): Promise<QueryResult<T>>
  /**
   * Runs `fn` in a transaction, committing on return and rolling back on throw.
   *
   * @example
   * ```ts
   * await db.transaction(async (tx) => {
   *   const user = await users.create(data, tx)
   *   tx.onCommit(() => events.emit(UserCreated(user)))
   *   return user
   * })
   * ```
   */
  transaction<T>(fn: (tx: Transaction) => Promise<T>, options?: TransactionOptions): Promise<T>
  /** Reports whether the database is reachable. */
  ping(): Promise<boolean>
  /** Closes the pool. */
  close(): Promise<void>
}

/** The application database. */
export const DATABASE: Token<Database> = token<Database>("Database")

/**
 * The database for the current tenant.
 *
 * Tenant-scoped. Bound only when the tenancy options supply a per-tenant connection.
 */
export const TENANT_DATABASE: Token<Database> = token<Database>("TenantDatabase")

/**
 * Reads and writes for one kind of thing.
 *
 * Every method takes an optional transaction rather than reading an ambient one, so a
 * repository call is enrolled in a unit of work only when the caller says so.
 */
export interface Repository<T, Id = string> {
  findById(id: Id, tx?: Transaction): Promise<T | undefined>
  findMany(criteria?: Readonly<Record<string, unknown>>, tx?: Transaction): Promise<readonly T[]>
  create(input: Omit<T, "id">, tx?: Transaction): Promise<T>
  update(id: Id, patch: Partial<T>, tx?: Transaction): Promise<T | undefined>
  delete(id: Id, tx?: Transaction): Promise<boolean>
  count(criteria?: Readonly<Record<string, unknown>>, tx?: Transaction): Promise<number>
}
