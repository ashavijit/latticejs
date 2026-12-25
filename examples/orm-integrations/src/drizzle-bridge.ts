import type { Statement, Transaction } from "@latticejs/data"
import { pgTable, text } from "drizzle-orm/pg-core"
import { PgDialect } from "drizzle-orm/pg-core/dialect"

export const ordersTable = pgTable("orders", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
})

const dialect = new PgDialect()

/**
 * Compiles any Drizzle query via `PgDialect` and executes it inside a LatticeJS
 * {@link Transaction} (`tx.execute`), keeping business writes and `Outbox.publish(..., { transaction: tx })`
 * in one atomic transaction.
 */
export async function executeDrizzle<T = unknown>(
  tx: Transaction,
  query: { toSQL(): { sql: string; params: unknown[] } },
): Promise<readonly T[]> {
  const compiled = query.toSQL()
  const statement: Statement = { text: compiled.sql, params: compiled.params }
  const result = await tx.execute<T>(statement)
  return result.rows
}

export function buildDrizzleInsertOrder(
  id: string,
  email: string,
): {
  toSQL(): { sql: string; params: unknown[] }
} {
  return dialect.sqlToQuery(
    // Parameterized SQL via Drizzle schema columns
    {
      queryChunks: [
        { value: ["insert into orders (id, email) values ("] },
        id,
        { value: [", "] },
        email,
        { value: [") returning id, email"] },
      ],
    } as never,
  )
}
