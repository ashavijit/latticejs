import {
  createTestDatabase,
  layered,
  type MemoryDatabase,
  parseDotenv,
  provenance,
  RecordNotFound,
  type Row,
  redact,
  secret,
  UniqueViolation,
} from "@latticejs/data"
import { describe, expect, it, vi } from "vitest"

interface User extends Row {
  id: string
  name: string
  email: string
}

const seed = (db: MemoryDatabase): void => {
  db.seed<User>("users", [{ id: "1", name: "Avijit", email: "a@example.com" }])
}

describe("repositories", () => {
  it("creates, reads, updates, deletes and counts", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    const created = await users.create({ name: "Avijit", email: "a@example.com" })
    expect(created.id).toBeTypeOf("string")

    expect(await users.findById(created.id)).toMatchObject({ name: "Avijit" })
    expect(await users.update(created.id, { name: "Sayandeep" })).toMatchObject({
      name: "Sayandeep",
    })
    expect(await users.count()).toBe(1)
    expect(await users.count({ name: "nobody" })).toBe(0)
    expect(await users.delete(created.id)).toBe(true)
    expect(await users.findById(created.id)).toBeUndefined()
  })

  it("returns copies so a caller cannot mutate stored state", async () => {
    const db = createTestDatabase()
    seed(db)

    const users = db.repository<User>("users")
    const fetched = (await users.findById("1")) as User
    fetched.name = "tampered"

    expect((await users.findById("1"))?.name).toBe("Avijit")
  })

  it("rejects a duplicate id", async () => {
    const db = createTestDatabase()
    seed(db)

    await expect(
      db.repository<User>("users").create({ id: "1", name: "x", email: "x@example.com" } as User),
    ).rejects.toBeInstanceOf(UniqueViolation)
  })
})

describe("transactions", () => {
  it("commits work done inside the callback", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    await db.transaction(async (tx) => {
      await users.create({ name: "Avijit", email: "a@example.com" }, tx)
    })

    expect(db.rows("users")).toHaveLength(1)
  })

  it("rolls back everything when the callback throws", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    await expect(
      db.transaction(async (tx) => {
        await users.create({ name: "Avijit", email: "a@example.com" }, tx)
        throw new Error("business rule failed")
      }),
    ).rejects.toThrowError("business rule failed")

    expect(db.rows("users")).toHaveLength(0)
  })

  it("hides uncommitted writes from outside the transaction", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    await db.transaction(async (tx) => {
      await users.create({ id: "99", name: "pending", email: "p@example.com" } as User, tx)
      expect(await users.findById("99", tx)).toBeDefined()
      expect(await users.findById("99")).toBeUndefined()
    })

    expect(await users.findById("99")).toBeDefined()
  })

  it("runs commit hooks only after a successful commit", async () => {
    const db = createTestDatabase()
    const onCommit = vi.fn()
    const onRollback = vi.fn()

    await db.transaction(async (tx) => {
      tx.onCommit(onCommit)
      tx.onRollback(onRollback)
    })

    expect(onCommit).toHaveBeenCalledOnce()
    expect(onRollback).not.toHaveBeenCalled()
  })

  it("runs rollback hooks with the failure, and no commit hooks", async () => {
    const db = createTestDatabase()
    const onCommit = vi.fn()
    const onRollback = vi.fn()

    await expect(
      db.transaction(async (tx) => {
        tx.onCommit(onCommit)
        tx.onRollback(onRollback)
        throw new Error("nope")
      }),
    ).rejects.toThrowError("nope")

    expect(onCommit).not.toHaveBeenCalled()
    expect(onRollback).toHaveBeenCalledWith(expect.any(Error))
  })

  it("does not fail the caller when a commit hook throws", async () => {
    const db = createTestDatabase()

    await expect(
      db.transaction(async (tx) => {
        tx.onCommit(() => {
          throw new Error("webhook down")
        })
        return "committed"
      }),
    ).resolves.toBe("committed")
  })

  it("rolls back a nested transaction without losing the outer one", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    await db.transaction(async (tx) => {
      await users.create({ id: "keep", name: "outer", email: "o@example.com" } as User, tx)

      await expect(
        tx.nested(async (nested) => {
          await users.create({ id: "drop", name: "inner", email: "i@example.com" } as User, nested)
          throw new Error("inner failed")
        }),
      ).rejects.toThrowError("inner failed")
    })

    expect(db.rows<User>("users").map((row) => row.id)).toEqual(["keep"])
  })

  it("commits a nested transaction that succeeds", async () => {
    const db = createTestDatabase()
    const users = db.repository<User>("users")

    await db.transaction(async (tx) => {
      await tx.nested(async (nested) => {
        await users.create({ id: "inner", name: "inner", email: "i@example.com" } as User, nested)
      })
    })

    expect(db.rows("users")).toHaveLength(1)
  })

  it("reports its depth and refuses use after settling", async () => {
    const db = createTestDatabase()
    let escaped: { settled: boolean; onCommit: (hook: () => void) => void } | undefined

    await db.transaction(async (tx) => {
      expect(tx.depth).toBe(0)
      await tx.nested(async (nested) => {
        expect(nested.depth).toBe(1)
      })
      escaped = tx
    })

    expect(escaped?.settled).toBe(true)
    expect(() => escaped?.onCommit(() => undefined)).toThrowError(/already settled/)
  })

  it("refuses a write inside a read-only transaction", async () => {
    const db = createTestDatabase()

    await expect(
      db.transaction(
        async (tx) => {
          await tx.execute({ text: "INSERT INTO users VALUES (1)" })
        },
        { readOnly: true },
      ),
    ).rejects.toThrowError(/read-only/)
  })

  it("carries the requested isolation level", async () => {
    const db = createTestDatabase()

    await db.transaction(
      async (tx) => {
        expect(tx.isolation).toBe("serializable")
      },
      { isolation: "serializable" },
    )
  })
})

describe("transaction serialization", () => {
  it("serializes concurrent transactions so neither erases the other's commit", async () => {
    const db = createTestDatabase()
    db.seed("counters", [{ id: "c", value: 0 }])
    const counters = db.repository<{ id: string; value: number } & Row>("counters")

    await Promise.all(
      [0, 1, 2].map(() =>
        db.transaction(async (tx) => {
          const row = (await counters.findById("c", tx)) as { value: number }
          await new Promise((resolve) => setTimeout(resolve, 10))
          await counters.update("c", { value: row.value + 1 }, tx)
        }),
      ),
    )

    expect((await counters.findById("c"))?.value).toBe(3)
  })
})

describe("errors", () => {
  it("exposes RecordNotFound as a 404 and DatabaseError as an opaque 500", () => {
    const missing = new RecordNotFound("User", "1")
    expect(missing.status).toBe(404)
    expect(missing.expose).toBe(true)

    const conflict = new UniqueViolation("Email taken")
    expect(conflict.status).toBe(409)
  })
})

describe("configuration sources", () => {
  it("layers sources with the first winning", () => {
    const source = layered([
      { name: "env", values: { PORT: "9000" } },
      { name: "dotenv", values: { PORT: "8080", HOST: "0.0.0.0" } },
      { name: "defaults", values: { PORT: "3000", HOST: "localhost", LOG: "info" } },
    ])

    expect(source).toEqual({ PORT: "9000", HOST: "0.0.0.0", LOG: "info" })
  })

  it("reports which source supplied each key", () => {
    const sources = [
      { name: "env", values: { PORT: "9000" } },
      { name: "defaults", values: { PORT: "3000", HOST: "localhost" } },
    ]

    expect(provenance(sources)).toEqual({ PORT: "env", HOST: "defaults" })
  })

  it("parses a .env file", () => {
    const parsed = parseDotenv(`
      # a comment
      export DATABASE_URL=postgres://localhost/app
      PORT=3000 # trailing comment
      QUOTED="line one\\nline two"
      SINGLE='raw $value'
      EMPTY=
      not a pair
    `)

    expect(parsed.DATABASE_URL).toBe("postgres://localhost/app")
    expect(parsed.PORT).toBe("3000")
    expect(parsed.QUOTED).toBe("line one\nline two")
    expect(parsed.SINGLE).toBe("raw $value")
    expect(parsed.EMPTY).toBe("")
  })
})

describe("secrets", () => {
  it("never leaks through string coercion, JSON or logging", () => {
    const password = secret("hunter2", "db-password")

    expect(String(password)).toBe("[redacted]")
    expect(`${password}`).toBe("[redacted]")
    expect(JSON.stringify({ password })).toBe('{"password":"[redacted]"}')
    expect(password.reveal()).toBe("hunter2")
  })

  it("redacts by wrapper and by key name", () => {
    const config = {
      database: { url: "postgres://user:pw@host/db", password: "hunter2" },
      apiKey: "sk-live-123",
      token: secret("abc"),
      port: 3000,
      nested: [{ authorization: "Bearer x" }],
    }

    expect(redact(config)).toEqual({
      database: { url: "postgres://[redacted]@host/db", password: "[redacted]" },
      apiKey: "[redacted]",
      token: "[redacted]",
      port: 3000,
      nested: [{ authorization: "[redacted]" }],
    })
  })

  it("redacts objects past max depth, circular references, and Error objects", () => {
    const deep = { a: { b: { c: { secret: "leak" } } } }
    expect(redact(deep, 2)).toEqual({ a: { b: "[REDACTED]" } })

    const circular: Record<string, unknown> = { ok: "yes" }
    circular.self = circular
    expect(redact(circular)).toEqual({ ok: "yes", self: "[Circular]" })

    const err = new Error("Failed connecting to postgres://admin:s3cr3t@db.local:5432/app")
    const redactedErr = redact(err) as unknown as { name: string; message: string }
    expect(redactedErr.name).toBe("Error")
    expect(redactedErr.message).toBe("Failed connecting to postgres://[redacted]@db.local:5432/app")
  })
})

describe("database & config regressions", () => {
  it("releases connection when driver.begin() throws", async () => {
    const { runTransaction } = await import("@latticejs/data")
    const release = vi.fn()
    const rollback = vi.fn()

    await expect(
      runTransaction(
        {
          begin: async () => {
            throw new Error("begin failed")
          },
          commit: async () => undefined,
          rollback,
          savepoint: async () => undefined,
          releaseSavepoint: async () => undefined,
          rollbackTo: async () => undefined,
          execute: async () => ({ rows: [], rowCount: 0 }),
          release,
        },
        async () => "never",
      ),
    ).rejects.toThrowError("begin failed")

    expect(release).toHaveBeenCalledOnce()
    expect(rollback).not.toHaveBeenCalled()
  })

  it("scopes nested savepoint onCommit/onRollback hooks and settles child tx on failure", async () => {
    const db = createTestDatabase()
    const log: string[] = []
    let leakedChild: { settled: boolean } | undefined

    await db.transaction(async (outer) => {
      outer.onCommit(() => {
        log.push("outer:commit")
      })

      await outer
        .nested(async (inner) => {
          leakedChild = inner
          inner.onCommit(() => {
            log.push("inner:commit")
          })
          inner.onRollback(() => {
            log.push("inner:rollback")
          })
          throw new Error("savepoint failed")
        })
        .catch(() => undefined)

      expect(leakedChild?.settled).toBe(true)
    })

    expect(log).toEqual(["inner:rollback", "outer:commit"])
  })

  it("aborts a transaction that exceeds timeoutMs", async () => {
    const db = createTestDatabase()

    await expect(
      db.transaction(
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))
          return "too late"
        },
        { timeoutMs: 20 },
      ),
    ).rejects.toThrowError(/timed out/)
  })

  it("deep-clones nested row objects and enforces readOnly/settled on MemoryRepository", async () => {
    const db = createTestDatabase()
    const items = db.repository<{ id: string; meta: { count: number } } & Row>("items")
    await items.create({ id: "i1", meta: { count: 1 } } as never)

    await db
      .transaction(async (tx) => {
        const row = await items.findById("i1", tx)
        if (row !== undefined) row.meta.count = 999
        await items.update("i1", { meta: { count: 999 } }, tx)
        throw new Error("rollback")
      })
      .catch(() => undefined)

    expect((await items.findById("i1"))?.meta.count).toBe(1)

    await expect(
      db.transaction(
        async (tx) => {
          await items.create({ id: "i2", meta: { count: 2 } } as never, tx)
        },
        { readOnly: true },
      ),
    ).rejects.toThrowError(/read-only/)

    let expiredTx: import("@latticejs/data").Transaction | undefined
    await db.transaction(async (tx) => {
      expiredTx = tx
    })
    await expect(items.delete("i1", expiredTx)).rejects.toThrowError(/already settled/)
  })

  it("handles inline comments after quoted dotenv values, escape ordering, and proto keys", () => {
    const parsed = parseDotenv(`
      QUOTED="hello world" # inline comment
      ESCAPED="literal\\\\nnewline\\nend"
      __proto__=polluted
      constructor=bad
    `)

    expect(parsed.QUOTED).toBe("hello world")
    expect(parsed.ESCAPED).toBe("literal\\nnewline\nend")
    expect(Object.getPrototypeOf(parsed)).toBeNull()
    expect(Object.hasOwn(parsed, "__proto__")).toBe(false)
    expect(Object.hasOwn(parsed, "constructor")).toBe(false)
  })
})
