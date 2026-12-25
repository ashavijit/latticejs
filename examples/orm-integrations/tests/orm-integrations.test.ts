import {
  type Database,
  MemoryDatabase,
  MemoryRepository,
  type QueryResult,
  type Statement,
  string,
  type Transaction,
  type TransactionOptions,
  uuid,
} from "@latticejs/data"
import { EventBus, event, Outbox, type OutboxRecord } from "@latticejs/events"
import { eq } from "drizzle-orm"
import { QueryBuilder } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"
import { executeDrizzle, ordersTable } from "../src/drizzle-bridge.js"
import { createKyselyBuilder, executeKysely } from "../src/kysely-bridge.js"
import { type PrismaClientLike, withPrismaOutbox } from "../src/prisma-bridge.js"

/** Spy Database wrapping MemoryDatabase so ORM SQL statements and transactional outbox are both recorded atomically. */
class SqlRecordingDatabase implements Database {
  readonly name = "sql-recording"
  readonly mem = new MemoryDatabase()
  readonly executedStatements: Statement[] = []
  committedStatements: Statement[] = []

  async query<T>(statement: Statement): Promise<QueryResult<T>> {
    return this.mem.query(statement)
  }

  async transaction<T>(
    fn: (tx: Transaction) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T> {
    return this.mem.transaction(async (inner) => {
      const staged: Statement[] = []
      const originalExecute = inner.execute.bind(inner)
      ;(inner as { execute: Transaction["execute"] }).execute = async <R>(
        statement: Statement,
      ): Promise<QueryResult<R>> => {
        staged.push(statement)
        this.executedStatements.push(statement)
        return originalExecute<R>(statement)
      }
      inner.onCommit(() => {
        this.committedStatements.push(...staged)
      })
      return fn(inner)
    }, options)
  }

  async ping(): Promise<boolean> {
    return true
  }

  async close(): Promise<void> {
    await this.mem.close()
  }
}

const OrderCreated = event("OrmOrderCreated", { orderId: uuid(), email: string() })

describe("ORM integrations with Lattice transactions and outbox", () => {
  it("runs Drizzle queries inside a Lattice transaction + Outbox and rolls back atomically", async () => {
    const db = new SqlRecordingDatabase()
    const bus = new EventBus()
    const delivered: string[] = []
    bus.subscribe({
      eventName: OrderCreated.eventName,
      handlerName: "on-created",
      dispatch: async (evt) => {
        delivered.push(evt.id)
      },
    })
    await bus.start()

    const outboxRepo = new MemoryRepository<OutboxRecord>(db.mem, "lattice_outbox")
    const outbox = new Outbox(outboxRepo, bus)
    const qb = new QueryBuilder()
    const orderId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"

    // Rollback case
    await expect(
      db.transaction(async (tx) => {
        const query = qb.select().from(ordersTable).where(eq(ordersTable.id, orderId))
        await executeDrizzle(tx, query)
        await outbox.publish(OrderCreated({ orderId, email: "fail@example.com" }), {
          transaction: tx,
        })
        throw new Error("abort drizzle tx")
      }),
    ).rejects.toThrow("abort drizzle tx")

    expect(db.committedStatements).toHaveLength(0)
    expect(await outboxRepo.findMany()).toHaveLength(0)

    // Commit case
    await db.transaction(async (tx) => {
      const selectQuery = qb.select().from(ordersTable).where(eq(ordersTable.id, orderId))
      await executeDrizzle(tx, selectQuery)
      await outbox.publish(OrderCreated({ orderId, email: "ok@example.com" }), {
        transaction: tx,
      })
    })

    expect(db.committedStatements).toHaveLength(1)
    expect(db.committedStatements[0]?.text).toContain('from "orders"')
    expect(db.committedStatements[0]?.params).toEqual([orderId])
    expect(await outbox.relayOnce()).toBe(1)
    expect(delivered).toHaveLength(1)
  })

  it("runs Kysely compiled queries inside a Lattice transaction + Outbox", async () => {
    const db = new SqlRecordingDatabase()
    const kysely = createKyselyBuilder()
    const bus = new EventBus()
    await bus.start()
    const outboxRepo = new MemoryRepository<OutboxRecord>(db.mem, "lattice_outbox")
    const outbox = new Outbox(outboxRepo, bus)
    const orderId = "3f2504e0-4f89-41d3-9a0c-0305e82c3302"

    await db.transaction(async (tx) => {
      const compiled = kysely
        .insertInto("orders")
        .values({ id: orderId, email: "kysely@example.com" })
        .compile()
      await executeKysely(tx, compiled)
      await outbox.publish(OrderCreated({ orderId, email: "kysely@example.com" }), {
        transaction: tx,
      })
    })

    expect(db.committedStatements[0]?.text).toContain('insert into "orders"')
    expect(db.committedStatements[0]?.params).toEqual([orderId, "kysely@example.com"])
    expect(await outboxRepo.findMany()).toHaveLength(1)
  })

  it("enrolls Prisma $transaction writes with Outbox atomically", async () => {
    const committedOrders: unknown[] = []
    const committedOutbox: unknown[] = []

    const fakePrisma: PrismaClientLike<{
      orders: { create(args: { data: { id: string; email: string } }): Promise<void> }
      outboxRow: { create(args: { data: Record<string, unknown> }): Promise<void> }
    }> = {
      async $transaction(fn) {
        const stagedOrders: unknown[] = []
        const stagedOutbox: unknown[] = []
        const result = await fn({
          orders: {
            create: async ({ data }) => {
              stagedOrders.push(data)
            },
          },
          outboxRow: {
            create: async ({ data }) => {
              stagedOutbox.push(data)
            },
          },
        })
        committedOrders.push(...stagedOrders)
        committedOutbox.push(...stagedOutbox)
        return result
      },
    }

    const orderId = "3f2504e0-4f89-41d3-9a0c-0305e82c3303"
    await expect(
      withPrismaOutbox(fakePrisma, async (tx, publish) => {
        await tx.orders.create({ data: { id: orderId, email: "bad@example.com" } })
        await publish(OrderCreated({ orderId, email: "bad@example.com" }))
        throw new Error("rollback prisma")
      }),
    ).rejects.toThrow("rollback prisma")

    expect(committedOrders).toHaveLength(0)
    expect(committedOutbox).toHaveLength(0)

    await withPrismaOutbox(fakePrisma, async (tx, publish) => {
      await tx.orders.create({ data: { id: orderId, email: "prisma@example.com" } })
      await publish(OrderCreated({ orderId, email: "prisma@example.com" }))
    })

    expect(committedOrders).toHaveLength(1)
    expect(committedOutbox).toHaveLength(1)
  })
})
