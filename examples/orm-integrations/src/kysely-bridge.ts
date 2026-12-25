import type { Transaction } from "@latticejs/data"
import {
  type CompiledQuery,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely"

export interface OrmDatabaseSchema {
  orders: {
    id: string
    email: string
  }
}

/**
 * Creates a typed Kysely query builder configured for Postgres SQL dialect without
 * owning a second pool; compiled queries run through Lattice's active {@link Transaction}.
 */
export function createKyselyBuilder(): Kysely<OrmDatabaseSchema> {
  return new Kysely<OrmDatabaseSchema>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  })
}

/** Executes a compiled Kysely query inside a Lattice {@link Transaction}. */
export async function executeKysely<R>(
  tx: Transaction,
  compiled: CompiledQuery<R>,
): Promise<readonly R[]> {
  const result = await tx.execute<R>({
    text: compiled.sql,
    params: compiled.parameters,
  })
  return result.rows
}
