import {
  type Database,
  DatabaseError,
  type IsolationLevel,
  type QueryResult,
  runTransaction,
  type Statement,
  type Transaction,
  type TransactionDriver,
  type TransactionOptions,
  UniqueViolation,
} from "@latticejs/data"
import pg from "pg"

export interface PostgresDatabaseOptions {
  /** `postgres://user:pass@host:port/db`. Overrides the individual fields. */
  url?: string
  host?: string
  port?: number
  user?: string
  password?: string
  database?: string
  /** TLS. `true`, or node `tls.ConnectionOptions` for custom CAs / client certs. */
  ssl?: boolean | pg.PoolConfig["ssl"]
  /** Maximum pooled connections. */
  poolSize?: number
  connectionTimeoutMs?: number
  /** Per-statement timeout enforced by the server. */
  statementTimeoutMs?: number
}

const ISOLATION: Record<IsolationLevel, string> = {
  "read-uncommitted": "READ UNCOMMITTED",
  "read-committed": "READ COMMITTED",
  "repeatable-read": "REPEATABLE READ",
  serializable: "SERIALIZABLE",
}

/**
 * PostgreSQL as `@latticejs/data`'s `Database`, on the battle-tested `pg` client.
 *
 * The deliberate division of labour: `pg` owns the wire — auth flavours, TLS chains, type
 * parsing, PgBouncer quirks, a decade of production edge cases — and the framework owns the
 * semantics: transactions run through the shared `runTransaction` engine, so commit and
 * rollback ordering, savepoint nesting and hook behaviour are identical to every other
 * driver, with each transaction pinned to one pooled connection as Postgres sessions
 * require. (The Redis adapter speaks its protocol directly because RESP is small enough to
 * own; the Postgres protocol is not, and a bespoke driver under a data layer is where
 * production incidents come from.)
 *
 * ```ts
 * DatabaseModule.forRoot({ adapter: new PostgresDatabase({ url: process.env.DATABASE_URL }) })
 * ```
 */
export class PostgresDatabase implements Database {
  readonly name = "postgres"
  readonly #pool: pg.Pool

  constructor(options: PostgresDatabaseOptions = {}) {
    this.#pool = new pg.Pool({
      ...(options.url === undefined ? {} : { connectionString: options.url }),
      ...(options.host === undefined ? {} : { host: options.host }),
      ...(options.port === undefined ? {} : { port: options.port }),
      ...(options.user === undefined ? {} : { user: options.user }),
      ...(options.password === undefined ? {} : { password: options.password }),
      ...(options.database === undefined ? {} : { database: options.database }),
      ...(options.ssl === undefined ? {} : { ssl: options.ssl }),
      max: options.poolSize ?? 10,
      connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
      ...(options.statementTimeoutMs === undefined
        ? {}
        : { statement_timeout: options.statementTimeoutMs }),
    })

    // Idle-connection failures (a restarting server, a dropped VPN) surface here; without a
    // listener each one is an uncaught exception that kills the process.
    this.#pool.on("error", () => undefined)
  }

  /** The underlying pool, for anything this surface does not cover. */
  get pool(): pg.Pool {
    return this.#pool
  }

  async query<T>(statement: Statement): Promise<QueryResult<T>> {
    try {
      const result = await this.#pool.query({
        text: statement.text,
        values: [...(statement.params ?? [])],
      })
      return { rows: result.rows as T[], rowCount: result.rowCount ?? result.rows.length }
    } catch (error) {
      throw translate(error)
    }
  }

  async transaction<T>(
    fn: (tx: Transaction) => Promise<T>,
    options: TransactionOptions = {},
  ): Promise<T> {
    const client = await this.#pool.connect()
    let broken = false

    const run = async (sql: string): Promise<void> => {
      try {
        await client.query(sql)
      } catch (error) {
        broken = true
        throw translate(error)
      }
    }

    const driver: TransactionDriver = {
      begin: ({ isolation, readOnly }) =>
        run(`BEGIN ISOLATION LEVEL ${ISOLATION[isolation]}${readOnly ? " READ ONLY" : ""}`),
      commit: () => run("COMMIT"),
      rollback: () => run("ROLLBACK"),
      savepoint: (name) => run(`SAVEPOINT ${quoteIdentifier(name)}`),
      releaseSavepoint: (name) => run(`RELEASE SAVEPOINT ${quoteIdentifier(name)}`),
      rollbackTo: (name) => run(`ROLLBACK TO SAVEPOINT ${quoteIdentifier(name)}`),
      execute: async <R>(statement: Statement) => {
        try {
          const result = await client.query({
            text: statement.text,
            values: [...(statement.params ?? [])],
          })
          return { rows: result.rows as R[], rowCount: result.rowCount ?? result.rows.length }
        } catch (error) {
          throw translate(error)
        }
      },
      release: () => client.release(broken),
    }

    return runTransaction(driver, fn, options)
  }

  async ping(): Promise<boolean> {
    try {
      const result = await this.query<{ ok: number }>({ text: "SELECT 1 AS ok" })
      return result.rows[0]?.ok === 1
    } catch {
      return false
    }
  }

  async close(): Promise<void> {
    await this.#pool.end()
  }

  /** Called by the framework during application shutdown. */
  async onApplicationShutdown(): Promise<void> {
    await this.close()
  }

  /** Reports whether Postgres answers. Contributes to the readiness probe. */
  async onHealthCheck(): Promise<boolean> {
    return this.ping()
  }

  /** A CRUD repository over one table. Identifiers are always quoted. */
  repository<T extends { id: string }>(table: string): PostgresRepository<T> {
    return new PostgresRepository<T>(this, table)
  }
}

/** The slice of a database a repository needs — also satisfied by test fakes. */
export interface SqlExecutor {
  query<T>(statement: Statement): Promise<QueryResult<T>>
}

/**
 * Straightforward CRUD over one table: every identifier quoted, every value bound.
 *
 * Deliberately not a query builder — anything past CRUD belongs in SQL via `db.query()` or
 * a real mapper (Drizzle/Kysely on `db.pool`). It exists so the Outbox and simple
 * aggregates run on Postgres unchanged.
 */
export class PostgresRepository<T extends { id: string }> {
  readonly #database: SqlExecutor
  readonly #table: string

  constructor(database: SqlExecutor, table: string) {
    this.#database = database
    this.#table = table
  }

  async findById(id: string, tx?: Transaction): Promise<T | undefined> {
    const result = await this.#run<T>(
      { text: `SELECT * FROM ${quoteIdentifier(this.#table)} WHERE "id" = $1`, params: [id] },
      tx,
    )
    return result.rows[0]
  }

  async findMany(
    criteria: Readonly<Record<string, unknown>> = {},
    tx?: Transaction,
  ): Promise<readonly T[]> {
    const { where, params } = buildWhere(criteria)
    const result = await this.#run<T>(
      { text: `SELECT * FROM ${quoteIdentifier(this.#table)}${where}`, params },
      tx,
    )
    return result.rows
  }

  async create(input: Omit<T, "id"> & { id?: string }, tx?: Transaction): Promise<T> {
    const entries = Object.entries(input as Record<string, unknown>).filter(
      ([, value]) => value !== undefined,
    )
    const columns = entries.map(([key]) => quoteIdentifier(key)).join(", ")
    const placeholders = entries.map((_, index) => `$${index + 1}`).join(", ")

    const result = await this.#run<T>(
      {
        text: `INSERT INTO ${quoteIdentifier(this.#table)} (${columns}) VALUES (${placeholders}) RETURNING *`,
        params: entries.map(([, value]) => serialize(value)),
      },
      tx,
    )

    const created = result.rows[0]
    if (created === undefined) {
      throw new DatabaseError(`INSERT into ${this.#table} returned nothing.`)
    }
    return created
  }

  async update(id: string, patch: Partial<T>, tx?: Transaction): Promise<T | undefined> {
    const entries = Object.entries(patch as Record<string, unknown>).filter(
      ([key, value]) => key !== "id" && value !== undefined,
    )
    if (entries.length === 0) return this.findById(id, tx)

    const assignments = entries
      .map(([key], index) => `${quoteIdentifier(key)} = $${index + 1}`)
      .join(", ")

    const result = await this.#run<T>(
      {
        text: `UPDATE ${quoteIdentifier(this.#table)} SET ${assignments} WHERE "id" = $${entries.length + 1} RETURNING *`,
        params: [...entries.map(([, value]) => serialize(value)), id],
      },
      tx,
    )
    return result.rows[0]
  }

  async delete(id: string, tx?: Transaction): Promise<boolean> {
    const result = await this.#run(
      { text: `DELETE FROM ${quoteIdentifier(this.#table)} WHERE "id" = $1`, params: [id] },
      tx,
    )
    return result.rowCount > 0
  }

  async count(criteria: Readonly<Record<string, unknown>> = {}, tx?: Transaction): Promise<number> {
    const { where, params } = buildWhere(criteria)
    const result = await this.#run<{ count: unknown }>(
      { text: `SELECT count(*) AS count FROM ${quoteIdentifier(this.#table)}${where}`, params },
      tx,
    )
    return Number(result.rows[0]?.count ?? 0)
  }

  #run<R>(statement: Statement, tx: Transaction | undefined): Promise<QueryResult<R>> {
    return tx === undefined ? this.#database.query<R>(statement) : tx.execute<R>(statement)
  }
}

function buildWhere(criteria: Readonly<Record<string, unknown>>): {
  where: string
  params: unknown[]
} {
  const entries = Object.entries(criteria)
  if (entries.length === 0) return { where: "", params: [] }

  const params: unknown[] = []
  const clauses = entries.map(([key, value]) => {
    if (value === null) return `${quoteIdentifier(key)} IS NULL`
    params.push(serialize(value))
    return `${quoteIdentifier(key)} = $${params.length}`
  })

  return { where: ` WHERE ${clauses.join(" AND ")}`, params }
}

/** Plain objects and arrays become JSON text, for json/jsonb columns; pg handles the rest. */
function serialize(value: unknown): unknown {
  if (
    value !== null &&
    typeof value === "object" &&
    !(value instanceof Date) &&
    !Buffer.isBuffer(value)
  ) {
    return JSON.stringify(value)
  }
  return value
}

/** Doubles embedded quotes — identifiers can never smuggle SQL. */
export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function translate(error: unknown): Error {
  const code = (error as { code?: string }).code
  const message = error instanceof Error ? error.message : String(error)

  if (code === "23505") return new UniqueViolation(message)
  if (error instanceof DatabaseError) return error
  return new DatabaseError(message, { cause: error, details: code === undefined ? {} : { code } })
}
