import { defineModule, type ModuleDefinition } from "latticejs-core"
import { MemoryDatabase } from "./memory-database.js"
import { DATABASE, type Database } from "./types.js"

export interface DatabaseModuleOptions {
  /** The connection pool. Defaults to the in-process database, which is for tests only. */
  adapter?: Database
}

/**
 * Provides the application database.
 *
 * The default adapter is in-process and non-durable — it exists so a service's transactional
 * logic is testable without a container, not so an application can ship without choosing a
 * real driver. Supply `adapter` in anything that stores data it expects to keep.
 *
 * @example
 * ```ts
 * @Module({ imports: [DatabaseModule.forRoot({ adapter: postgres({ url }) })] })
 * class AppModule {}
 * ```
 */
export const DatabaseModule: {
  forRoot(options?: DatabaseModuleOptions): ModuleDefinition
} = {
  forRoot(options: DatabaseModuleOptions = {}): ModuleDefinition {
    const adapter = options.adapter ?? new MemoryDatabase()

    return defineModule({
      name: "database",
      global: true,
      internal: true,
      providers: [{ provide: DATABASE, useValue: adapter }],
      exports: [DATABASE],
    })
  },
}

/** Builds an in-process database, for tests. */
export function createTestDatabase(): MemoryDatabase {
  return new MemoryDatabase()
}
