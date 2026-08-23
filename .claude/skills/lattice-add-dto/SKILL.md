---
name: lattice-add-dto
description: Use when defining, extending or changing a LatticeJS contract — "add a DTO", "new schema", "validate this body", "dto()", "Infer", "parse vs safeParse", "serialize the response", "string().min", "enumOf", "union discriminator", "jsonSchema()", "openapi()", "fromStandardSchema", "reuse a zod schema", "version the API contract", "rename a response field", "is this a breaking change", "regenerate OpenAPI", "VALIDATION_FAILED". Covers the schema builders, Infer/InferInput, parse vs safeParse, the serialization allowlist, versioning a contract without breaking clients, regenerating OpenAPI, and the changeset rule for a shipped route's DTO.
---

# Define or change a LatticeJS contract

Read first: [`docs/packages/data.md`](../../../docs/packages/data.md) §3–§10 (contracts, primitives,
combinators, `Infer`, parse/serialize surface, `fromStandardSchema`).
Locked decisions: [`docs/CANON.md`](../../../docs/CANON.md) §8, §9, §16, §18.

A DTO is a contract, not a validation class. One declaration yields runtime validation, the static
type, OpenAPI, JSON Schema, the wire serializer, the 422 error shape, and a `SchemaNode` in the
Application Graph. Declare the shape once; never write a second interface beside it.

---

## Step 1 — Name it, and put it in the owning module

```ts
// src/modules/orders/order-dto.ts
import { array, dto, enumOf, literal, number, object, string, union, uuid,
         type Infer } from "@latticejs/data/dto"

const CardPayment = object({ kind: literal("card"), last4: string().length(4) })
const BankPayment = object({ kind: literal("bank"), iban: string().min(15).max(34) })

export const OrderDTO = dto("Order", {
  id: uuid(7),
  status: enumOf(["pending", "paid", "shipped"] as const),
  payment: union([CardPayment, BankPayment]),          // auto-discriminated on `kind`
  lines: array(object({ sku: string(), qty: number().int().positive() })).min(1),
  note: string().max(500).optional(),
  currency: string().length(3).default("INR"),
})

export type Order = Infer<typeof OrderDTO>
```

- `dto(name, shape)` — use for anything that reaches the wire. The name becomes
  `#/components/schemas/Order` and graph node `schema:Order`.
- `dto(shape)` — anonymous, legal for a local inline shape; emits an inline OpenAPI schema and **no
  graph node**. Do not use it on a route.
- Names are `PascalCase` singular. File is `kebab-case.ts` in the module that owns the concept.

## Step 2 — Use the right builder

Primitives: `string() number() boolean() date() uuid(4|7) email() literal(v) enumOf(values)`.
Combinators: `object(shape) array(item) union(members) intersection(a,b) record(k,v) tuple(members)`.
Modifiers (methods, chainable, immutable): `.optional() .nullable() .default(v) .transform(fn)
.refine(fn, issue) .describe(text) .meta(patch) .brand<B>()`.

Constraint sets: string `.min .max .length .pattern .trim .lowercase .nonEmpty .url .slug .datetime
.ulid .coerce`; number `.min .max .gt .lt .int .positive .nonNegative .multipleOf .finite .safe
.coerce`; array `.min .max .length .nonEmpty .unique .uniqueBy`; object `.strict .strip .passthrough
.partial .required .pick .omit .extend .merge .catchall`; date `.min .max .past .future`.

Four rules that bite:

1. **Nothing coerces except `date()`.** `"12"` is not a `number` unless you write `number().coerce()`.
   Route `params`/`query`/`headers` are coerced by the pipeline; `body` is not.
2. **`.transform()` is a barrier.** `string().trim().min(1)` rejects `"   "`; `string().min(1).trim()`
   accepts it. Constraints after a transform validate the transformed value.
3. **`enumOf`, not `enum`** — `enum` is a reserved word. Always `as const` on the values array.
4. **`dto()` objects are `.strict()` by default** — an unknown key is an `UNRECOGNIZED_KEY` issue.

Custom messages carry stable codes and become part of your public API:

```ts
const Password = string()
  .min(12, { code: "PASSWORD_TOO_SHORT", message: "Use at least 12 characters" })
  .pattern(/[^a-zA-Z0-9]/, { code: "PASSWORD_NEEDS_SYMBOL", message: "Add one symbol" })
```

## Step 3 — Derive types, never declare them twice

```ts
type Order      = Infer<typeof OrderDTO>        // what a handler receives
type OrderInput = InferInput<typeof OrderDTO>   // what a client may send
```

They diverge as soon as `.default()` or `.transform()` appears:

```ts
const S = number().default(10).transform((n) => String(n))
type Out = Infer<typeof S>        // string
type In  = InferInput<typeof S>   // number | undefined
```

Use `InferInput` for request bodies and client SDK types; `Infer` everywhere inside the app. Never
hand-write an `interface Order`; if you catch one, delete it and re-point imports at `Infer<>`.

## Step 4 — parse vs safeParse vs serialize

| Method | Use at | On failure |
| --- | --- | --- |
| `parse(input)` | Boundaries you control, where a throw is correct — startup, migrations, a trusted job payload | throws `ValidationError` (HTTP 422) |
| `safeParse(input)` | Anywhere untrusted input needs a branch — the route pipeline uses this | returns `{ ok: false, issues, error }` |
| `deserialize(input)` | JSON that is untrusted *and* was written by us — cache reads, event payloads | throws `ValidationError` |
| `serialize(value)` | Every outbound response and every cached write | throws `LATTICE_SERIALIZE_FAILED` |

`ok` is the discriminant, not `success`:

```ts
const result = CreateUserDTO.safeParse(payload)
if (!result.ok) {
  ctx.logger.warn("invalid payload", { issues: result.issues.length })
  return result.error            // the pipeline renders the canonical 422 envelope
}
const user = await users.create(result.value)   // typed CreateUser
```

`serialize()` is **not** `JSON.stringify`. It is an allowlist walk: keys absent from the schema are
dropped, `Date` → ISO-8601, `bigint` → decimal string, `Secret<T>` → `"[redacted]"`, `undefined`
keys omitted, `Map`/`Set` rejected. That is the mechanism that stops a `passwordHash` column
leaking — which is why every route needs a response DTO, and why an anonymous `dto(shape)` on a
route is a bug.

Validation errors are aggregated (all issues, capped at 100), deterministically ordered, and never
echo the input value. Do not reshape them by hand.

## Step 5 — Reusing an existing zod/valibot/arktype schema

```ts
import { z } from "zod"
import { fromStandardSchema } from "@latticejs/data/dto"

export const CreateUserDTO = fromStandardSchema(
  z.object({ name: z.string().min(2), email: z.string().email() }),
  { name: "CreateUser" },
)
```

It is accepted anywhere a `Contract` is: route bodies, event payloads, config blocks. Two caveats
`lattice doctor` will remind you of: the bridge cannot strip un-modelled keys (pass
`options.serialize` if you need output filtering), and a vendor with no JSON Schema converter
throws `LATTICE_SCHEMA_NOT_CONVERTIBLE` **at bootstrap** unless you pass `options.jsonSchema`.

Do not add zod as a dependency of a `packages/*` workspace package — `core` and `data` ship zero
runtime dependencies.

## Step 6 — Changing a contract that is already shipped

**A changed DTO on a shipped route is a breaking change and needs a changeset.** No exceptions for
"it's only a rename" — a rename is exactly what breaks a client.

| Change | Breaking? | Required action |
| --- | --- | --- |
| Add an `.optional()` field to a **request** DTO | no | changeset `patch`, doc update |
| Add a field to a **response** DTO | no | changeset `patch` (clients ignore unknown keys) |
| Make a request field required, or add a required field | **yes** | version the contract (below) + `major` changeset |
| Tighten a constraint (`.min(2)` → `.min(8)`) | **yes** | version the contract + `major` changeset |
| Rename or remove any field | **yes** | version the contract + `major` changeset |
| Change a field's type, or `.optional()` → required | **yes** | version the contract + `major` changeset |
| Change a custom issue `code` | **yes** | never do this; codes are frozen once shipped |
| Loosen a constraint, add an enum member consumed only by us | no | changeset `patch` |

### Versioning without breaking clients

Add a new named contract beside the old one and a new route version. Never mutate the shipped one.

```ts
// src/modules/users/user-dto.ts
export const CreateUserDTO = dto("CreateUser", {
  name: string().min(2),
  email: email(),
})

/** v2: `name` split into given/family. CreateUser stays until 2027-02-01. */
export const CreateUserV2DTO = dto("CreateUserV2", {
  givenName: string().min(1),
  familyName: string().min(1),
  email: email(),
})
```

```ts
@Post("/", { responses: { 201: UserDTO }, deprecated: true })
create(@Body(CreateUserDTO) input: CreateUser) { … }

@Version("2")
@Post("/", { responses: { 201: UserDTO } })
createV2(@Body(CreateUserV2DTO) input: CreateUserV2) { … }
```

Rules for the transition: keep the old contract for at least one minor release with
`deprecated: true` in its route options; map old → new in one place (a single adapter function, not
in both handlers); delete the old contract only in a `major` with the removal named in the
changeset.

Cached shapes are versioned separately — bump the `v{schemaVersion}` segment in `cacheKey()` when a
cached payload's shape changes incompatibly.

## Step 7 — Regenerate and verify

```bash
pnpm lattice build                                   # writes dist/schemas.json, routes.json
jq '.["schema:CreateUserV2"]' dist/schemas.json      # the emitted JSON Schema 2020-12
pnpm lattice graph --format=json | jq '.routes[] | select(.path=="/users") | .schemas'
pnpm lattice doctor                                  # http/missing-validation, http/undocumented-route
pnpm lattice graph --diff dist/graph.main.json       # prints "~ route:POST /users … (breaking)"
```

The `--diff` line against `main`'s graph is the honest breaking-change detector — run it before you
write the changeset, and paste its output into the PR description.

## Checklist

- [ ] Named `dto("Name", …)` for anything on a route, an event or a config block.
- [ ] Types come from `Infer` / `InferInput`; no hand-written parallel interface.
- [ ] `enumOf([...] as const)`; no coercion assumed except `date()`.
- [ ] `safeParse` on untrusted input, `parse` only where a throw is the right outcome.
- [ ] Response DTO exists and lists **only** the fields the client may see.
- [ ] Custom issue codes are `SCREAMING_SNAKE_CASE` and new — never reused, never renamed.
- [ ] Type-level test added to `test/dto/types.test-d.ts` if the shape has optional/default/transform.
- [ ] Round-trip test: `DTO.deserialize(DTO.serialize(value))` deep-equals `value`.
- [ ] Rejection test asserting exact `path` + `code` for each constraint that matters.
- [ ] Breaking change ⇒ new versioned contract, `major` changeset, doc update, deprecation date.
- [ ] `pnpm lattice build && pnpm lattice doctor` both clean.

Related: [`lattice-add-route`](../lattice-add-route/SKILL.md) ·
[Contracts guide](../../../docs/guides/contracts.md) ·
[Data spec](../../../docs/packages/data.md)
