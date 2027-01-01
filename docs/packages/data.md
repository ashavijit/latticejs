# API Reference: `latticejs-data`

`latticejs-data` owns schema validation (`dto()`), JSON Schema 2020-12 / OpenAPI 3.1 generation, Standard Schema v1 interoperability, typed multi-tier caching (`CacheManager`), and savepoint-capable SQL database & repository transactions.

```bash
npm install latticejs-core latticejs-data
```

---

## Schema & DTO Engine (`dto`, Primitives, Combinators, Bridge)

### `dto<S extends ShapeOf>(shape, options?)`

Creates a named `Dto<S>` combining runtime parsing, TypeScript type inference, OpenAPI 3.1 export, and response stripping.

- **Options (`DtoOptions`):**
  - `name?: string` — Component name used in OpenAPI/AsyncAPI `$ref` (defaults to `Anonymous<n>`).
  - `strict?: boolean` (`false`) — Rejects undeclared properties with validation issues.
  - `description?: string`
- **Methods on `Dto` / `Schema<T>`:**
  - `.parse(value): T` — Returns parsed output or throws `ValidationError`.
  - `.safeParse(value): SafeParseResult<T>` — Returns `{ success: true, data }` or `{ success: false, issues }`.
  - `.deserialize(value)` / `.safeDeserialize(value)` — Wire parsing aliases.
  - `.serialize(value)` — Strips undeclared fields cleanly before emitting responses.
  - `.jsonSchema(): JsonSchema` / `.openapi(): JsonSchema`
  - `.optional()`, `.nullable()`, `.default(valOrFn)`, `.describe(text)`

```ts
import { array, coerce, dto, enums, type Infer, string, uuid, ValidationError } from "latticejs-data"

export const CreateWebhookDto = dto(
  {
    id: uuid().optional(),
    targetUrl: string().url(),
    events: array(enums(["order.created", "order.paid"])).min(1),
    retries: coerce.number().int().min(0).max(10).default(3),
  },
  { name: "CreateWebhook", strict: true },
)

export type CreateWebhook = Infer<typeof CreateWebhookDto>

try {
  const valid = CreateWebhookDto.parse({ targetUrl: "https://hook.dev", events: ["order.paid"], retries: "5" })
  console.log(valid.retries) // 5 (coerced number)
} catch (err) {
  if (err instanceof ValidationError) {
    console.error(err.details) // Structured field issues array
  }
}
```

### Primitives, Combinators & Standard Schema Bridge

- **Primitives:** `string()`, `number()`, `integer()`, `boolean()`, `date()`, `email()`, `uuid()`, `url()`, `literal(val)`, `enums([...])`, `unknown()`, `never()`.
- **Coercers (`coerce`):** `coerce.string()`, `coerce.number()`, `coerce.boolean()`, `coerce.date()`.
- **Combinators:** `object(shape, opts?)`, `array(schema, opts?)`, `record(k, v)`, `tuple([...])`, `union([...])`, `lazy(fn)`.
- **OpenAPI / JSON Schema utilities:** `toOpenApi(schema, name?)`, `componentRef(name)`, `withNull(schema)`.
- **Standard Schema (`StandardSchemaV1`):** `fromStandardSchema(schema, opts?)` wraps Zod, Valibot, or ArkType validators cleanly; `isStandardSchema(value)` checks compatibility.

---

## Caching (`CacheModule`, `CacheManager`, `MemoryCacheAdapter`)

### `CacheModule.forRoot(options?)` & `createTestCache(options?)`

Binds global `CACHE` token (`CacheManager`) backed by `MemoryCacheAdapter` (or `RedisCacheAdapter` when passed via `adapter`). Registers `OnHealthCheck` and shutdown cleanup automatically.

### `CacheManager` Methods

- `get<T>(key): Promise<T | undefined>`
- `set<T>(key, value, options?: { ttlMs?: number; staleWhileRevalidateMs?: number; tags?: readonly string[] }): Promise<void>`
- `has(key): Promise<boolean>`
- `delete(key): Promise<boolean>`
- `invalidateByTag(tag): Promise<number>`
- `clear(): Promise<void>`
- `getOrSet<T>(key, factory: () => Promise<T>, options?: GetOrSetOptions): Promise<T>` — Coalesces concurrent cold misses so only one factory invocation runs; serves stale entries immediately during SWR window while refreshing asynchronously.
- `namespace(segment): CacheManager` — Returns prefixed view (for example `cache.namespace(tenant.id)`).
- `stats(): CacheStats` — Returns `{ hits, misses, stale, coalesced }`.

---

## Database & Transactions (`DatabaseModule`, `Database`, `runTransaction`)

### `DatabaseModule.forRoot(options?)` & `createTestDatabase()`

Binds `DATABASE` token globally (`MemoryDatabase` by default, or `PostgresDatabase` in production). Automatically enrolls in readiness health probes (`ping()`) and closes connection pools on shutdown.

### `Database`, `Transaction`, & `Repository<T, Id>`

- `db.query<Row>(text, params?)` / `db.execute(statement)`
- `db.transaction<T>(fn: (tx: Transaction) => Promise<T>, options?: TransactionOptions): Promise<T>`
  - Options: `{ isolation?: IsolationLevel, readOnly?: boolean }` (`"read-uncommitted" | "read-committed" | "repeatable-read" | "serializable"`).
  - Nested `db.transaction()` or `runTransaction(driver, fn, { parentTx })` creates named SQL `SAVEPOINT`s automatically.
  - `tx.onCommit(fn)` queues callbacks running strictly after outermost commit succeeds.
- `Repository<T, Id>` interface: `findById(id, tx?)`, `findMany(criteria?, tx?)`, `create(input, tx?)`, `update(id, patch, tx?)`, `delete(id, tx?)`.
- Typed DB Errors: `DatabaseError`, `UniqueViolation`, `RecordNotFound`, `TransactionReadOnly`, `TransactionSettled`.

---

## ConfigModule & CacheAdapter Interfaces

### `ConfigModule.forRoot(definition, options?)`

Provided in `packages/data/src/config/` to bind a `latticejs-core` `defineConfig()` schema directly into the DI container so services resolve configuration cleanly via tokens without calling `.load()` at import time.

### Implementing a Custom `CacheAdapter`

Custom cache backends (e.g., Memcached, DynamoDB DAX, Cloudflare KV) implement five compact methods in `packages/data/src/cache/adapter.ts`:

```ts
export interface CacheEntry {
  readonly value: unknown
  readonly expiresAt: number | undefined
  readonly staleUntil: number | undefined
  readonly tags: readonly string[]
}

export interface CacheAdapter {
  readonly name: string
  get(key: string): Promise<CacheEntry | undefined>
  set(key: string, entry: CacheEntry): Promise<void>
  delete(key: string): Promise<boolean>
  invalidateByTag(tag: string): Promise<number>
  clear(): Promise<void>
  ping?(): Promise<boolean>
  close?(): Promise<void>
}
```

Helpers `isExpired(entry, now)` and `isStale(entry, now)` are exported from `latticejs-data` so every custom adapter evaluates TTL and `staleWhileRevalidateMs` windows identically to `MemoryCacheAdapter` and `RedisCacheAdapter`.

### Checking DTO Validation Programmatically

Every `dto()` validates deeply nested objects, arrays, discriminated unions, and `record()` maps in one pass without short-circuiting at the first field:

```ts
const parsed = CreateWebhookDto.safeDeserialize(untrustedJson)
if (!parsed.success) {
  // Exact dotted Issue entries for form UI mapping
  for (const issue of parsed.issues) {
    console.warn(`${issue.path}: [${issue.code}] ${issue.message}`)
  }
}
```

### Keyed Data Token Exports Summary

- `DATABASE` (`Token<Database>`) — Root application SQL database injected across repositories.
- `TENANT_DATABASE` (`Token<Database>`) — Tenant-scoped SQL database resolved inside `Scope.Tenant` or `Scope.Request`.
- `CACHE` (`Token<CacheManager>`) & `TENANT_CACHE` (`Token<CacheManager>`) & `CACHE_ADAPTER` (`Token<CacheAdapter>`).

## Related Reading

- [Contracts, DTOs & Schemas](/docs/concepts/contracts-and-schemas) — Validation & Standard Schema guide.
- [Database Integration & Transactions](/docs/guides/database-and-transactions) — Savepoints and ORM integrations.
- [Caching & Rate Limiting](/docs/guides/caching-and-rate-limiting) — Stampede protection & Redis configuration.
