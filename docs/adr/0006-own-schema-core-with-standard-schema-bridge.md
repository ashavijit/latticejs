# 0006. Own Schema Core with a Standard Schema Bridge

Ship a minimal first-party schema core in `@latticejs/data/dto` instead of depending on zod, and provide `fromStandardSchema()` so zod, valibot and arktype schemas work anywhere a DTO is accepted.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §8](../CANON.md), [CANON §2](../CANON.md), [CANON §16](../CANON.md), `@latticejs/data`, `@latticejs/http`, `@latticejs/events`

## Context

CANON §1 names the contract system as the third pillar: **one schema declaration yields runtime
validation, static types, OpenAPI, JSON Schema, serialization and error shapes**. That is a bigger
claim than "we validate request bodies", and it determines whether we can own the schema layer or
must rent it.

```ts
const CreateUserDTO = dto({ name: string().min(2), email: email(), age: number().optional() })
type CreateUser = Infer<typeof CreateUserDTO>

CreateUserDTO.parse(x) · safeParse(x) · serialize(x) · openapi() · jsonSchema()
```

The obvious move is to depend on zod. It is excellent, ubiquitous, and would save months. The
reasons that is nonetheless the wrong call for a *framework*:

1. **Version lock is contagious.** A framework that depends on `zod@3` forces every user onto
   `zod@3`. The zod 3 → 4 transition churned the internal `_def` representation that every
   third-party OpenAPI generator relied on; frameworks that had built on it shipped breaking majors
   to follow. We would be handing our release cadence to another project.
2. **We need the internals, and internals are not API.** OpenAPI generation, JSON Schema emission,
   serialization and error shaping all require walking the schema's internal representation. zod's
   `_def` is explicitly not stable public API. Building four headline features on an undocumented
   structure is building on sand — this is precisely why `zod-to-openapi` and friends break on every
   zod minor.
3. **Serialization is not zod's problem.** `parse()` is input validation. `serialize()` — taking a
   domain object and producing the wire form, dropping fields the caller may not see, formatting
   dates, applying `@Exclude`-equivalent rules — is an output concern zod does not model. We would
   need a parallel system anyway, and then two representations to keep in sync.
4. **`@latticejs/data` should stay dependency-free.** CANON §16 mandates zero runtime dependencies
   for `core` and requires every dependency elsewhere to be justified. zod 3 is roughly 60 kB
   minified; it is a fine dependency for an application and a heavy one for a framework's second
   package, against a 100 ms cold-start budget.
5. **But lock-in is worse than either.** A large fraction of the target audience already has
   thousands of lines of zod. Telling them to rewrite is a non-starter, and it is not a fight worth
   having.

Meanwhile, **Standard Schema** exists: a minimal `~standard` interface, agreed on by zod, valibot,
arktype and others, exposing `validate(value)` and the inferred type. It is a spec, not a package —
adopting it costs one interface declaration and zero runtime bytes.

## Decision

Ship our own minimal schema core **and** accept any Standard Schema validator.

### 1. The first-party core

`@latticejs/data/dto`, zero runtime dependencies, ~14 kB minified target for the full surface.
Deliberately small: primitives, containers, a fixed set of refinements, and the four outputs.

```ts
import { dto, string, number, email, uuid, date, array, object, type Infer } from "@latticejs/data/dto"

export const CreateUserDTO = dto({
  name: string().min(2).max(64),
  email: email(),
  age: number().int().min(0).optional(),
  tags: array(string()).default([]),
})

export type CreateUser = Infer<typeof CreateUserDTO>
```

Every DTO exposes exactly five operations:

| Operation | Signature | Purpose |
| --- | --- | --- |
| `parse` | `(input: unknown) => T` | Validate, coerce, throw `ValidationError` |
| `safeParse` | `(input: unknown) => { ok: true; value: T } \| { ok: false; issues: Issue[] }` | Validate without throwing |
| `serialize` | `(value: T) => unknown` | Produce the wire form (dates → ISO, drop `internal` fields) |
| `openapi` | `() => OpenAPISchemaObject` | OpenAPI 3.1 fragment |
| `jsonSchema` | `() => JSONSchema7` | Draft 2020-12 |

**Non-goals, stated so scope stays closed:** no `.transform()` chains with arbitrary user functions
in the graph path (transforms are not serializable, so they live on the route, not the DTO), no
recursive-type inference gymnastics beyond one `lazy()` level, no branded-type DSL, no async
refinements in phase 1, no codecs. If a user needs those, they use zod through the bridge.

### 2. The internal representation is ours and it is data

The core is a **schema AST**, not a chain of closures:

```ts
type SchemaNode =
  | { kind: "string"; checks: StringCheck[]; format?: "email" | "uuid" | "date-time" }
  | { kind: "number"; checks: NumberCheck[]; int?: boolean }
  | { kind: "boolean" }
  | { kind: "array"; item: SchemaNode; checks: ArrayCheck[] }
  | { kind: "object"; fields: Record<string, SchemaNode>; strict: boolean }
  | { kind: "union"; options: SchemaNode[] }
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "optional"; inner: SchemaNode }
  | { kind: "nullable"; inner: SchemaNode }
  | { kind: "lazy"; ref: string }
```

This is the decision that makes the rest work. Because the AST is plain JSON:

- It lands directly in the Application Graph as a `dto:*` node
  ([ADR 0003](0003-application-graph-as-ir.md)), which is what makes OpenAPI generation free rather
  than a second discovery pass.
- `dist/schemas.json` (CANON §13) is a projection, not a serializer.
- `openapi()` and `jsonSchema()` are ~200-line pure functions over the AST, with no dependency on
  another project's internals.
- Validators are **compiled once** at bootstrap: `compile(node) => (input: unknown) => Result`,
  producing a specialised closure per schema. This is where the throughput comes from — the hot path
  does no AST walking.

### 3. The Standard Schema bridge

Anywhere a DTO is accepted, a Standard Schema validator is accepted:

```ts
import { z } from "zod"
import { fromStandardSchema } from "@latticejs/data/dto"
import { Controller, Post } from "@latticejs/http"

const CreateUser = z.object({ name: z.string().min(2), email: z.string().email() })

@Controller("/users")
export class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Post({ body: fromStandardSchema(CreateUser) })
  create(input: { body: z.infer<typeof CreateUser> }) {
    return this.users.create(input.body)
  }
}
```

`fromStandardSchema()` returns a `DTO<T>` whose `parse`/`safeParse` delegate to the foreign
validator and whose issues are normalised into our `Issue[]` shape, so the error response is
identical regardless of which validator produced it (CANON §9). `Infer<>` flows through correctly.

**What the bridge cannot do, and says so.** `openapi()` and `jsonSchema()` on a bridged schema throw
`LATTICE_SCHEMA_NOT_INTROSPECTABLE` unless the caller supplies the fragment:

```ts
fromStandardSchema(CreateUser, {
  openapi: zodToJsonSchema(CreateUser),   // user's choice of converter
})
```

This is honest rather than magical: Standard Schema deliberately does not expose structure, so
nothing can derive a spec from it. `lattice doctor` reports every bridged schema on a route without
an OpenAPI fragment, because that is a hole in the generated spec:

```text
⚠ 2 routes use bridged schemas with no OpenAPI fragment — they will be `{}` in openapi.json
    route:POST /users        body ← zod schema at src/users/dto.ts:8
    route:PATCH /users/:id   body ← zod schema at src/users/dto.ts:19
  Fix: pass `{ openapi }` to fromStandardSchema(), or port the schema to dto()
```

The bridged schema still appears in the graph as `dto:*` with `"source": "standard-schema"`, so the
route node is complete even when the spec fragment is not.

### 4. Which to use

We recommend the first-party `dto()` for anything on a route, an event payload or a config schema —
because those are the things that need OpenAPI, serialization and graph representation. The bridge
is for schemas a team already owns, for validation that our core deliberately does not do
(complex refinements, transforms, discriminated unions with runtime narrowing), and for migration.

## Consequences

### Positive

- **`@latticejs/data` keeps zero runtime dependencies**, so the minimum viable install
  (`core` + `http`, which pulls `data`) has an empty third-party closure. This is the main lever on
  the 100 ms cold-start budget (CANON §16).
- **OpenAPI and JSON Schema generation are built on a stable structure we own.** No breakage from
  someone else's internal refactor, ever. The `zod-to-openapi`-breaks-every-minor failure mode is
  designed out.
- **Serialization is first-class**, because we designed the AST with an output direction. `serialize()`
  is a real function, not a `JSON.stringify()` with hopes.
- **DTOs are graph nodes** ([ADR 0003](0003-application-graph-as-ir.md)), so `lattice routes` shows
  contracts, `lattice doctor` can find unused and undocumented schemas, and `dist/schemas.json` is
  free.
- **No lock-in either way.** Users with a zod codebase adopt LatticeJS without a rewrite; users
  starting fresh get a smaller install. We win both conversations.
- **Validators compile once**, so per-request validation is a specialised closure rather than an AST
  walk — necessary for the < 15% HTTP overhead budget (CANON §16).
- **One error shape.** Bridged and native validators both produce the CANON §9 wire format, so
  clients cannot tell which was used.

### Negative

- **We are maintaining a validator, forever.** This is the largest scope commitment in the project
  after the container. Unicode-aware string length, `Number` edge cases (`-0`, `NaN`, precision),
  date parsing, deep partials, and JSON Schema draft conformance are all long tails, and each is a
  place a competitor already has years of bug reports absorbed.
- **We will be less capable than zod, permanently, and that is a feature request treadmill.** Every
  missing refinement is an issue. The answer is often "use the bridge", which reads as a deflection
  even when it is correct.
- **Two validation paths mean two sets of behaviour.** Coercion rules, error ordering, and how
  unknown keys are treated differ between our core and zod. We normalise the *shape* of issues, not
  the *content*, so a team using both gets subtly different messages for the same bad input.
- **The bridge has a real hole.** No introspection means no spec, and users will hit the
  `LATTICE_SCHEMA_NOT_INTROSPECTABLE` error and consider the bridge half-finished. It is inherent to
  Standard Schema, but we own the disappointment.
- **Security surface.** A validator is on the untrusted-input path. ReDoS in an `email()` pattern, a
  prototype-pollution bug in object parsing, or unbounded recursion in `lazy()` are our CVEs now.
  This requires a fuzz suite (`packages/data/test/fuzz/`) that a dependency would have given us free.
- **Test cost.** CANON §16 requires 90% line coverage on `data`. A validator's branch space is large;
  this will be one of the highest test-to-source ratios in the repo.

### Neutral

- Standard Schema is a young spec. Adopting it costs one interface declaration, so if it stalls we
  lose nothing; if it wins we get valibot and arktype users free.
- The schema AST is a public contract for its *node kinds* (they appear in `graph.json`) but an
  implementation detail for its *compiled validators*. That split needs stating in the DTO spec.
- Config (`defineConfig()`) and event payloads (`event("UserCreated", {...})`) reuse the same core,
  so improvements land in three places at once. That amortises the maintenance cost meaningfully.
- We will not add a `dto` → zod exporter. One-directional interop is the supported story.

## Alternatives considered

### A. Depend on zod

Make `zod` a dependency (or peer dependency) of `@latticejs/data` and build DTOs as a thin wrapper.

**Why rejected:** three specific failures. (1) It couples our majors to zod's — the zod 3 → 4
`_def` churn would have forced a LatticeJS major for a change users did not ask for. (2) OpenAPI,
JSON Schema and serialization all require walking `_def`, which is explicitly not public API; we
would be building four headline features on an unstable structure, which is the documented cause of
`zod-to-openapi` breaking repeatedly. (3) It puts ~60 kB and a transitive version constraint into
the minimum install, against a zero-dependency bar for `data` and a 100 ms cold-start budget. As a
*peer* dependency it is worse, not better: every user must install and pin it, and version conflicts
become their problem.

### B. Depend on a Standard Schema validator abstractly — no first-party core at all

Require users to bring their own validator, accept anything with `~standard`, and ship no `dto()`.

**Why rejected:** it deletes the third pillar. Standard Schema exposes validation only — no
structure — so OpenAPI generation, JSON Schema emission, serialization and DTO graph nodes all
become impossible or user-supplied. CANON §8's "one declaration yields six things" collapses to "one
declaration yields one thing, bring your own for the rest", which is the state of the art we are
trying to improve on. It also means `lattice new` cannot produce a working example without asking
the user to pick a validator first.

### C. Wrap TypeBox / use JSON Schema as the native representation

Adopt JSON Schema as the internal representation directly (TypeBox-style), getting `jsonSchema()`
for free and OpenAPI nearly free.

**Why rejected:** JSON Schema is a poor authoring surface and a poor serialization model. Authoring
is verbose enough that TypeBox itself ships a builder DSL, so we would be writing our own DSL
anyway — the same work, minus control over the AST. More decisively, JSON Schema has no concept of an
output direction: there is no way to express "this field is accepted on input but never emitted", or
"`Date` in memory, ISO 8601 on the wire", which is half of what `serialize()` is for. We would end
up with a second, non-standard representation for output and the drift problem we rejected in
alternative A. Depending on TypeBox specifically also reintroduces the version-coupling objection,
plus a runtime dependency on Ajv for anything beyond structural checks.

### D. Ship our own core but no bridge

Own the schema layer completely and require DTOs everywhere. Cleaner story, one code path.

**Why rejected:** it is a rewrite mandate on a codebase's most-touched shared types. A team with 400
zod schemas will not adopt a framework that requires porting all of them before the first endpoint
serves, and no amount of "ours is better" changes that arithmetic. The bridge costs roughly 150
lines and one interface, and it converts "rewrite everything first" into "migrate the schemas you
want spec generation for". That is the difference between an evaluable framework and one that gets
closed after the README.

### E. Ship our own core and a zod-specific adapter with full introspection

Instead of the generic Standard Schema bridge, write a zod-aware adapter that reads `_def` and can
therefore produce OpenAPI from zod schemas too.

**Why rejected:** it re-adopts the exact coupling alternative A was rejected for, just without the
dependency declaration — we would be reading undocumented internals and breaking on zod minors,
except now our users would blame us and we would have no version constraint to defend ourselves
with. It also privileges one validator over valibot and arktype for no principled reason. Users who
want zod schemas in their OpenAPI spec pass their own converter's output through
`fromStandardSchema(schema, { openapi })` — their converter, their version, their problem when zod
changes.

## References

- [CANON §8 — Contracts (DTO)](../CANON.md)
- [CANON §2 — Package boundary and subpath exports](../CANON.md)
- [CANON §16 — Quality bars](../CANON.md)
- [Standard Schema specification](https://standardschema.dev)
- [raw.md §8, §9 — DTO system and transformations](../../raw.md)
- [Data package spec](../packages/data.md)
- [ADR 0001 — Six package boundary](0001-six-package-boundary.md)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [ADR 0007 — HTTP adapter abstraction](0007-http-adapter-abstraction.md)
