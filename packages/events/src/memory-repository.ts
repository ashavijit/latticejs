import type { Repository, Row, Transaction } from "@latticejs/data"

/**
 * A `Map`-backed repository for tests and single-process deployments — the default store
 * for workflow runs and jobs.
 *
 * Durability is process-lifetime only: a restart loses interrupted runs and pending jobs,
 * so production deployments that need crash recovery point the engine at a real database
 * repository (the Postgres adapter's works as-is).
 */
export class InMemoryRepository<T extends Row & { id: string }> implements Repository<T> {
  readonly #rows = new Map<string, T>()

  async findById(id: string, _tx?: Transaction): Promise<T | undefined> {
    const row = this.#rows.get(id)
    return row === undefined ? undefined : { ...row }
  }

  async findMany(
    criteria?: Readonly<Record<string, unknown>>,
    _tx?: Transaction,
  ): Promise<readonly T[]> {
    const rows = [...this.#rows.values()]
    if (criteria === undefined) return rows.map((row) => ({ ...row }))
    return rows
      .filter((row) =>
        Object.entries(criteria).every(
          ([key, value]) => (row as Record<string, unknown>)[key] === value,
        ),
      )
      .map((row) => ({ ...row }))
  }

  async create(input: Omit<T, "id"> & { id?: string }, _tx?: Transaction): Promise<T> {
    const id = input.id ?? `row_${crypto.randomUUID()}`
    if (this.#rows.has(id)) {
      throw new Error(`Row "${id}" already exists.`)
    }
    const row = { ...input, id } as unknown as T
    this.#rows.set(id, row)
    return { ...row }
  }

  async update(id: string, patch: Partial<T>, _tx?: Transaction): Promise<T | undefined> {
    const existing = this.#rows.get(id)
    if (existing === undefined) return undefined
    const updated = { ...existing, ...patch, id }
    this.#rows.set(id, updated)
    return { ...updated }
  }

  async delete(id: string, _tx?: Transaction): Promise<boolean> {
    return this.#rows.delete(id)
  }

  async count(criteria?: Readonly<Record<string, unknown>>, _tx?: Transaction): Promise<number> {
    return (await this.findMany(criteria)).length
  }
}
