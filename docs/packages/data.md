# @latticejs/data

Contracts (DTO), cache, database abstraction and configuration sources — one package, four
subpaths: `@latticejs/data/dto`, `/cache`, `/database`, `/config` (root re-exports all).

**Status:** Implemented and tested · **Written from the code, 2026-08-23** · Depends on core

---

## Contracts (`/dto`)

One declaration yields runtime validation, the static type, JSON Schema 2020-12, the
OpenAPI fragment, and serialization:

```ts
const CreateUser = dto({
  name: string().min(2),
  email: email(),                          // trimmed, lower-cased, format-checked
  age: integer().min(0).optional(),
  role: enums(["admin", "user"]).default("user"),
}, { name: "CreateUser" })

type CreateUser = Infer<typeof CreateUser>  // { name: string; email: string; age?: number; role: "admin"|"user" }

CreateUser.parse(x)        // throws ValidationError (422) listing EVERY issue with paths
CreateUser.safeParse(x)    // { success, data | issues }
CreateUser.serialize(v)    // wire form; object() strips undeclared keys
CreateUser.jsonSchema()    // draft 2020-12 — nullability as type unions, defaulted fields not required
CreateUser.openapi()       // titled 3.1 fragment
```

Primitives: `string` (min/max/length/nonempty/pattern/trim/lowercase), `number`/`integer`
(min/max/positive/nonnegative/multipleOf; NaN and Infinity rejected), `boolean`, `date`
(Date or ISO string in, Date out, ISO on the wire), `uuid`, `email`, `url`, `literal`,
`enums`, `unknown`, `never`. Combinators: `object` (strip by default; `.strict()` rejects
unknown keys, `.passthrough()` keeps them; `.extend/.pick/.omit/.partial`), `array`
(min/max/nonempty/unique), `union` (closest-branch errors), `record`, `tuple`. Modifiers on
everything: `.optional() .nullable() .default() .refine() .transform() .describe()`.
Prototype-polluting keys are never copied. `AnySchema` is the sanctioned variance escape
hatch. `fromStandardSchema(zodSchema)` bridges zod/valibot/arktype — and **refuses** an
async validator instead of silently skipping validation.

## Cache (`/cache`)

```ts
const user = await cache.getOrSet(`user:${id}`, () => repo.findById(id), {
  ttlMs: 60_000,
  staleWhileRevalidateMs: 300_000,
  tags: [`user:${id}`],
})
```

`getOrSet` coalesces concurrent misses — a hot key expiring under load runs the factory
**once**, not once per waiter; a failing factory is not cached and rejects every waiter.
Stale-while-revalidate serves the old value and refreshes once in the background. Tag
invalidation, LRU-bounded memory adapter (`CacheAdapter` is the extension point for Redis),
`stats()` counters, and `namespace(tenant.id)` views. `CacheModule.forRoot()` binds `CACHE`
plus request-scoped `TENANT_CACHE` — tenant-prefixed by construction, resolved from ambient
context so the module does not force tenancy on single-tenant apps.

## Database (`/database`)

Deliberately not an ORM — the framework owns the **transaction boundary** only; use
Drizzle/Prisma/Kysely for mapping.

```ts
await db.transaction(async (tx) => {
  const user = await users.create(input, tx)         // repositories take an explicit tx
  await tx.nested(async (inner) => { ... })          // savepoint; inner rollback keeps outer
  tx.onCommit(() => bus.emit(UserCreated(user)))     // fires only after durable commit
  tx.onRollback((err) => metrics.count("rollback"))
})
```

`runTransaction` is the shared engine every driver reuses: commit/rollback ordering,
savepoint nesting, hook semantics (a throwing commit-hook is logged, never reported as a
failed write), settled-transaction guards, read-only enforcement. `MemoryDatabase` has real
snapshot/savepoint behaviour with **serialized** transactions (SQLite-style writers), so
transactional logic is testable without a container. Errors: `DatabaseError` (opaque 500),
`UniqueViolation` (409), `RecordNotFound` (404), `TransactionSettled`, `TransactionReadOnly`.

## Configuration (`/config`)

Core owns `defineConfig`/`env` (it boots first, with zero deps); this layer adds sources:
`layered([env, dotenv, defaults])` with first-match precedence, `provenance()` reporting
which source supplied each key, a small `.env` parser, and `Secret` — `[redacted]` through
`String()`, template literals, `JSON.stringify` and `util.inspect`; only `.reveal()` reads
it. `redact()` scrubs structures by wrapper and by key name.
