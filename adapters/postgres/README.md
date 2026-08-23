# @latticejs/adapter-postgres

PostgreSQL driver for `@latticejs/data`: a pooled `Database` implementation, transactions
routed through the framework's shared transaction engine (savepoint nesting, `onCommit`
hooks, isolation levels), and a repository that generates fully parameterized SQL with
quoted identifiers.

```ts
import { PostgresDatabase } from "@latticejs/adapter-postgres"

const db = new PostgresDatabase({
  url: process.env.DATABASE_URL,       // postgres://user:pass@host:5432/db
  poolSize: 10,
  connectTimeoutMs: 5_000,
  statementTimeoutMs: 30_000,
})

const users = db.repository<{ id: string; email: string }>("users")

await db.transaction(async (tx) => {
  await users.create({ id, email }, tx)
  tx.onCommit(() => audit.record(id))
})
```

## Built on `pg` — deliberately

The Redis and NATS adapters speak their wire protocols directly, because RESP2 and the
core-NATS text protocol are small enough to own completely. The PostgreSQL protocol is
not: extended query protocol, SCRAM-SHA-256 channel binding, the OID type system, COPY,
notifications, and a decade of edge cases around PgBouncer, RDS, and TLS renegotiation.
A hand-rolled client would be a permanent liability pretending to be a feature.

So this adapter depends on [`pg`](https://node-postgres.com) — the most battle-tested
Postgres client in the ecosystem — and adds the Lattice-shaped surface on top. The CANON
zero-dependency rule applies to `@latticejs/core`; adapters exist precisely so that
dependencies like this one live at the edge, justified and contained.

## What you get

| Concern | Behaviour |
| --- | --- |
| Pooling | `pg.Pool` with `poolSize`, connect timeout, per-session `statement_timeout`; idle-client errors are absorbed, never crash the process |
| Transactions | Pinned client per transaction through the shared `runTransaction` engine — nested `tx.nested()` maps to savepoints, `onCommit`/`onRollback` fire correctly, `ISOLATION LEVEL` honoured |
| Repository | `create`/`findById`/`findMany`/`update`/`delete`/`count` with `RETURNING *`, `IS NULL` handling in filters, object values serialized to JSON for `jsonb` columns |
| Injection safety | Every value is a bind parameter; every identifier passes through `quoteIdentifier` (`"` doubled) |
| Error translation | `23505` → `UniqueViolation` (the framework maps it to HTTP 409); everything else → `DatabaseError` with the server message preserved |
| Health | `ping()` / `onHealthCheck()` issue `SELECT 1`, wired for `@latticejs/http` health probes |
| Outbox | The repository satisfies the `@latticejs/events` outbox store contract — verified end to end against real Postgres in CI |

## Testing

SQL generation is unit-tested against a capturing executor (no server needed). The
integration suite — CRUD, transaction semantics, savepoints, unique violations, the full
transactional outbox — runs whenever `PG_URL` is set; CI provides a `postgres:16` service
container. Without `PG_URL` those tests skip rather than fake: there is no wire fake for
`pg`, and pretending otherwise would test the fake.

## Non-goals

Migrations, query building beyond CRUD, LISTEN/NOTIFY, and streaming replication belong in
your application or a dedicated tool, not in this adapter.
