import type { Repository, Transaction } from "@latticejs/data"
import type { WorkflowRunRecord } from "./workflow-engine.js"

/**
 * A `Map`-backed run store for tests and single-process deployments.
 *
 * Durability is process-lifetime only — a restart loses interrupted runs, so production
 * deployments that need {@link WorkflowEngine.resume} should point the engine at a real
 * database repository (the Postgres adapter's works as-is).
 */
export class InMemoryWorkflowStore implements Repository<WorkflowRunRecord> {
  readonly #rows = new Map<string, WorkflowRunRecord>()

  async findById(id: string, _tx?: Transaction): Promise<WorkflowRunRecord | undefined> {
    const row = this.#rows.get(id)
    return row === undefined ? undefined : { ...row }
  }

  async findMany(
    criteria?: Readonly<Record<string, unknown>>,
    _tx?: Transaction,
  ): Promise<readonly WorkflowRunRecord[]> {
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

  async create(
    input: Omit<WorkflowRunRecord, "id"> & { id?: string },
    _tx?: Transaction,
  ): Promise<WorkflowRunRecord> {
    const id = input.id ?? `run_${crypto.randomUUID()}`
    if (this.#rows.has(id)) {
      throw new Error(`Workflow run "${id}" already exists.`)
    }
    const row = { ...input, id } as WorkflowRunRecord
    this.#rows.set(id, row)
    return { ...row }
  }

  async update(
    id: string,
    patch: Partial<WorkflowRunRecord>,
    _tx?: Transaction,
  ): Promise<WorkflowRunRecord | undefined> {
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
