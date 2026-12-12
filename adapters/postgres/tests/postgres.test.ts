import {
  PostgresDatabase,
  PostgresRepository,
  quoteIdentifier,
  type SqlExecutor,
} from "@latticejs/adapter-postgres"
import {
  DatabaseError,
  type QueryResult,
  type Statement,
  string,
  UniqueViolation,
  uuid,
} from "@latticejs/data"
import { EventBus, event, Outbox, type OutboxRecord } from "@latticejs/events"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

/** Captures every statement, replies from a script — for asserting the SQL itself. */
class CapturingExecutor implements SqlExecutor {
  readonly statements: Statement[] = []
  replies: QueryResult<unknown>[] = []

  async query<T>(statement: Statement): Promise<QueryResult<T>> {
    this.statements.push(statement)
    return (this.replies.shift() ?? { rows: [], rowCount: 0 }) as QueryResult<T>
  }
}

interface OutboxRow {
  id: string
  eventName: string
  payload: unknown
  attempts: number
  deliveredAt: string | null
}

describe("SQL generation", () => {
  it("quotes identifiers so they can never smuggle SQL", () => {
    expect(quoteIdentifier("users")).toBe('"users"')
    expect(quoteIdentifier('u"; DROP TABLE users; --')).toBe('"u""; DROP TABLE users; --"')
  })

  it("binds every value and treats null as IS NULL", async () => {
    const executor = new CapturingExecutor()
    const repo = new PostgresRepository<OutboxRow>(executor, "outbox")

    await repo.findMany({ deliveredAt: null, eventName: "UserCreated" })

    expect(executor.statements[0]?.text).toBe(
      'SELECT * FROM "outbox" WHERE "deliveredAt" IS NULL AND "eventName" = $1',
    )
    expect(executor.statements[0]?.params).toEqual(["UserCreated"])
  })

  it("inserts with RETURNING and JSON-serializes object values", async () => {
    const executor = new CapturingExecutor()
    executor.replies = [{ rows: [{ id: "1" }], rowCount: 1 }]
    const repo = new PostgresRepository<OutboxRow>(executor, "outbox")

    await repo.create({ eventName: "E", payload: { a: 1 }, attempts: 0, deliveredAt: null })

    expect(executor.statements[0]?.text).toBe(
      'INSERT INTO "outbox" ("eventName", "payload", "attempts", "deliveredAt") VALUES ($1, $2, $3, $4) RETURNING *',
    )
    expect(executor.statements[0]?.params).toEqual(["E", '{"a":1}', 0, null])
  })

  it("updates only the given columns and skips undefined", async () => {
    const executor = new CapturingExecutor()
    executor.replies = [{ rows: [{ id: "x" }], rowCount: 1 }]
    const repo = new PostgresRepository(executor, "t")

    await repo.update("x", { attempts: 2, skipped: undefined } as never)

    expect(executor.statements[0]?.text).toBe(
      'UPDATE "t" SET "attempts" = $1 WHERE "id" = $2 RETURNING *',
    )
    expect(executor.statements[0]?.params).toEqual([2, "x"])
  })

  it("rejects empty and NUL identifiers and supports schema-qualified table names", async () => {
    expect(() => quoteIdentifier("")).toThrow(DatabaseError)
    expect(() => quoteIdentifier("a\0b")).toThrow(DatabaseError)

    const executor = new CapturingExecutor()
    const dotted = new PostgresRepository<{ id: string }>(executor, "public.users")
    await dotted.findById("1")
    expect(executor.statements[0]?.text).toBe('SELECT * FROM "public"."users" WHERE "id" = $1')

    const tuple = new PostgresRepository<{ id: string }>(executor, ["app", "orders"])
    await tuple.findById("2")
    expect(executor.statements[1]?.text).toBe('SELECT * FROM "app"."orders" WHERE "id" = $1')
  })

  it("emits DEFAULT VALUES on create({}), filters undefined in WHERE, and preserves arrays and Uint8Arrays", async () => {
    const executor = new CapturingExecutor()
    executor.replies = [
      { rows: [{ id: "auto" }], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [{ id: "2" }], rowCount: 1 },
    ]
    const repo = new PostgresRepository<{ id: string; tags?: string[]; raw?: Uint8Array }>(
      executor,
      "items",
    )

    await repo.create({})
    expect(executor.statements[0]?.text).toBe('INSERT INTO "items" DEFAULT VALUES RETURNING *')
    expect(executor.statements[0]?.params).toEqual([])

    await repo.findMany({ id: "1", skipped: undefined })
    expect(executor.statements[1]?.text).toBe('SELECT * FROM "items" WHERE "id" = $1')
    expect(executor.statements[1]?.params).toEqual(["1"])

    const bytes = new Uint8Array([1, 2, 3])
    await repo.create({ tags: ["a", "b"], raw: bytes })
    expect(executor.statements[2]?.params?.[0]).toEqual(["a", "b"])
    const rawParam = executor.statements[2]?.params?.[1]
    expect(Buffer.isBuffer(rawParam)).toBe(true)
    expect(Buffer.isBuffer(rawParam) && rawParam.equals(Buffer.from([1, 2, 3]))).toBe(true)
  })

  it("tracks aborted transactions, supports savepoint recovery, sets statement_timeout, and forwards pool errors", async () => {
    const poolErrors: Error[] = []
    const db = new PostgresDatabase({ onError: (error) => poolErrors.push(error) })
    const sentSql: string[] = []
    let failNext = false

    const fakeClient = {
      query: async (arg: string | { text: string }) => {
        const sql = typeof arg === "string" ? arg : arg.text
        sentSql.push(sql)
        if (failNext) {
          failNext = false
          throw Object.assign(new Error("syntax error"), { code: "42601" })
        }
        return { rows: [], rowCount: 0 }
      },
      release: () => undefined,
    }
    ;(db.pool as unknown as { connect: () => Promise<typeof fakeClient> }).connect = async () =>
      fakeClient

    // 1. Aborted transaction must reject commit() instead of silently succeeding.
    await expect(
      db.transaction(
        async (tx) => {
          failNext = true
          try {
            await tx.execute({ text: "BAD SQL" })
          } catch {
            // User swallowed the error; PG transaction is now in aborted state (25P02).
          }
        },
        { timeoutMs: 2500 },
      ),
    ).rejects.toThrow(/aborted/i)

    expect(sentSql).toContain("SET LOCAL statement_timeout = 2500")
    expect(sentSql).toContain("ROLLBACK")
    expect(sentSql).not.toContain("COMMIT")

    // 2. Savepoint rollback clears aborted state so outer transaction commits.
    sentSql.length = 0
    await db.transaction(async (tx) => {
      try {
        await tx.nested(async (inner) => {
          failNext = true
          await inner.execute({ text: "BAD SQL" })
        })
      } catch {
        // Savepoint rolled back cleanly.
      }
    })
    expect(sentSql).toContain("COMMIT")

    // 3. Pool errors are forwarded to onError.
    db.pool.emit("error", new Error("idle boom"), fakeClient as never)
    expect(poolErrors.map((e) => e.message)).toEqual(["idle boom"])

    await db.close()
  })
})

/**
 * Everything below runs against genuine PostgreSQL — provided by a service container in CI
 * (`PG_URL`), skipped locally when none is reachable.
 */
const PG_URL = process.env["PG_URL"]

describe.skipIf(PG_URL === undefined)("against real PostgreSQL", () => {
  let db: PostgresDatabase
  const table = `t_${Date.now()}`

  beforeAll(async () => {
    db = new PostgresDatabase({ url: PG_URL as string, poolSize: 4 })
    await db.query({
      text: `CREATE TABLE ${quoteIdentifier(table)} (
        "id" text PRIMARY KEY,
        "name" text NOT NULL,
        "count" integer NOT NULL DEFAULT 0
      )`,
    })
    await db.query({
      text: `CREATE TABLE ${quoteIdentifier(`${table}_outbox`)} (
        "id" text PRIMARY KEY,
        "eventName" text NOT NULL,
        "payload" jsonb NOT NULL,
        "occurredAt" text NOT NULL,
        "correlation" jsonb,
        "deliveredAt" text,
        "attempts" integer NOT NULL DEFAULT 0,
        "failedAt" text,
        "lastError" text
      )`,
    })
  })

  afterAll(async () => {
    await db.query({ text: `DROP TABLE IF EXISTS ${quoteIdentifier(table)}` })
    await db.query({ text: `DROP TABLE IF EXISTS ${quoteIdentifier(`${table}_outbox`)}` })
    await db.close()
  })

  it("pings and reports health", async () => {
    expect(await db.ping()).toBe(true)
    expect(await db.onHealthCheck()).toBe(true)
  })

  it("does repository CRUD with real types", async () => {
    const repo = db.repository<{ id: string; name: string; count: number }>(table)

    const created = await repo.create({ id: "a", name: "first", count: 1 })
    expect(created).toMatchObject({ id: "a", name: "first", count: 1 })

    expect(await repo.findById("a")).toMatchObject({ name: "first" })
    expect((await repo.update("a", { count: 5 }))?.count).toBe(5)
    expect(await repo.count({ name: "first" })).toBe(1)
    expect(await repo.delete("a")).toBe(true)
    expect(await repo.findById("a")).toBeUndefined()
  })

  it("maps unique violations to the framework's 409", async () => {
    const repo = db.repository<{ id: string; name: string; count: number }>(table)
    await repo.create({ id: "dup", name: "x", count: 0 })

    await expect(repo.create({ id: "dup", name: "y", count: 0 })).rejects.toBeInstanceOf(
      UniqueViolation,
    )
    await repo.delete("dup")
  })

  it("commits and rolls back through the shared transaction engine", async () => {
    const repo = db.repository<{ id: string; name: string; count: number }>(table)

    await db.transaction(async (tx) => {
      await repo.create({ id: "tx1", name: "committed", count: 0 }, tx)
    })
    expect(await repo.findById("tx1")).toBeDefined()

    await expect(
      db.transaction(async (tx) => {
        await repo.create({ id: "tx2", name: "doomed", count: 0 }, tx)
        throw new Error("business rule failed")
      }),
    ).rejects.toThrowError("business rule failed")
    expect(await repo.findById("tx2")).toBeUndefined()

    await repo.delete("tx1")
  })

  it("nests via savepoints: inner rollback keeps outer work", async () => {
    const repo = db.repository<{ id: string; name: string; count: number }>(table)

    await db.transaction(async (tx) => {
      await repo.create({ id: "keep", name: "outer", count: 0 }, tx)

      await expect(
        tx.nested(async (inner) => {
          await repo.create({ id: "drop", name: "inner", count: 0 }, inner)
          throw new Error("inner failed")
        }),
      ).rejects.toThrowError("inner failed")
    })

    expect(await repo.findById("keep")).toBeDefined()
    expect(await repo.findById("drop")).toBeUndefined()
    await repo.delete("keep")
  })

  it("runs the transactional outbox end to end on real Postgres", async () => {
    const UserCreated = event("PgUserCreated", { userId: uuid(), email: string() })
    const VALID = { userId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", email: "a@example.com" }

    const bus = new EventBus()
    bus.registerDefinition(UserCreated)
    const delivered: string[] = []
    bus.subscribe({
      eventName: UserCreated.eventName,
      handlerName: "sink",
      dispatch: async (instance) => {
        delivered.push(instance.id)
      },
    })
    await bus.start()

    const repo = db.repository<OutboxRecord & { id: string }>(`${table}_outbox`)
    const outbox = new Outbox(repo as never, bus)

    // Rolled back: the event never existed.
    await expect(
      db.transaction(async (tx) => {
        await outbox.publish(UserCreated(VALID), { transaction: tx })
        throw new Error("rolled back")
      }),
    ).rejects.toThrowError("rolled back")
    expect(await outbox.relayOnce()).toBe(0)

    // Committed: durable, delivered once, marked.
    const instance = UserCreated(VALID)
    await db.transaction(async (tx) => {
      await outbox.publish(instance, { transaction: tx })
    })

    expect(await outbox.relayOnce()).toBe(1)
    expect(delivered).toEqual([instance.id])
    expect(await outbox.relayOnce()).toBe(0)
  })
})
