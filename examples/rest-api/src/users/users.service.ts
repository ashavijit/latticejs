import { Injectable } from "@latticejs/core"
import {
  DATABASE,
  type Database,
  MemoryDatabase,
  MemoryRepository,
  type Repository,
  type Row,
} from "@latticejs/data"

export interface UserRecord extends Row {
  id: string
  name: string
  email: string
}

@Injectable({ deps: [DATABASE] })
export class UsersService {
  readonly #db: Database
  readonly #repo: Repository<UserRecord>

  constructor(db: Database) {
    this.#db = db
    this.#repo = new MemoryRepository<UserRecord>(
      db instanceof MemoryDatabase ? db : new MemoryDatabase(),
      "users",
    )
  }

  async list(limit = 50, offset = 0): Promise<readonly UserRecord[]> {
    const all = await this.#repo.findMany()
    return all.slice(offset, offset + limit)
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    return this.#repo.findById(id)
  }

  async create(input: { name: string; email: string }): Promise<UserRecord> {
    return this.#db.transaction((tx) =>
      this.#repo.create({ id: crypto.randomUUID(), ...input } as Omit<UserRecord, "id">, tx),
    )
  }

  async update(
    id: string,
    patch: { name?: string | undefined; email?: string | undefined },
  ): Promise<UserRecord | undefined> {
    const clean: Partial<UserRecord> = {
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.email === undefined ? {} : { email: patch.email }),
    }
    return this.#db.transaction((tx) => this.#repo.update(id, clean, tx))
  }

  async remove(id: string): Promise<boolean> {
    return this.#db.transaction((tx) => this.#repo.delete(id, tx))
  }
}
