---
name: lattice-add-route
description: Use when adding or changing an HTTP endpoint in a LatticeJS app — "add a route", "new endpoint", "GET /users/:id", "POST handler", "@Controller", "@Get", "@Post", "@Body", "@Param", "createRouter", "router.get", "validate()", "handler()", "response DTO", "serialize the response", "attach a guard", "rate limit this route", "wrap it in a transaction", "OpenAPI operation", "route returns 404", "http/undocumented-route", "http/missing-validation". Covers both authoring forms, the params/query/body contract, response serialization, error mapping, which pipeline stages to attach, OpenAPI metadata, and the integration test with createTestApp().
---

# Add an HTTP route to LatticeJS

Read first: [`docs/packages/http.md`](../../../docs/packages/http.md) §3–§5 (decorators, functional
API, pipeline), §9 (validation/serialization), §12 (error mapping).
Locked decisions: [`docs/CANON.md`](../../../docs/CANON.md) §7, §8, §9.

A route is a `RouteNode` in the Application Graph. Everything downstream — `lattice routes`,
OpenAPI, doctor rules, the compiled dispatch table — reads that node. Declare the contract and the
stages; do not hand-roll parsing or response shaping inside the handler.

---

## Step 1 — Define the contracts first

Never add a route before its DTOs exist. One file per contract group, in the owning module.

```ts
// src/modules/users/user-dto.ts
import { date, dto, email, number, string, uuid, type Infer } from "@latticejs/data/dto"

export const UserIdDTO = dto("UserId", { id: uuid(7) })

export const CreateUserDTO = dto("CreateUser", {
  name: string().min(2).max(80),
  email: email(),
  age: number().int().min(13).optional(),
})

export const UserDTO = dto("User", {
  id: uuid(7),
  name: string(),
  email: email(),
  createdAt: date(),
})

export type CreateUser = Infer<typeof CreateUserDTO>
```

Contract rules that matter here (details in [`lattice-add-dto`](../lattice-add-dto/SKILL.md)):

- `params`, `query` and `headers` are **coerced** (`"42"` → `42`); `body` is **not**.
- A named `dto("User", …)` becomes `#/components/schemas/User` and graph node `schema:User`.
- The response DTO is an **allowlist**: fields absent from it never leave the process. This is what
  makes a `passwordHash` leak structurally impossible — always declare a response schema.

## Step 2 — Write the route, in one of the two forms

Both lower to the same `RouteNode`. Match the surrounding module's style.

### Decorator form

```ts
// src/modules/users/user-controller.ts
import { Inject } from "@latticejs/core"
import { Body, Controller, Ctx, Get, Param, Post, Query, Use,
         type RequestContext, rateLimit, transaction } from "@latticejs/http"
import { UserService } from "./user-service.js"
import { CreateUserDTO, UserDTO, UserIdDTO, type CreateUser } from "./user-dto.js"

@Controller("/users", { tags: ["users"] })
export class UserController {
  @Inject(UserService) private readonly users!: UserService

  @Get("/:id", { summary: "Fetch one user", responses: { 200: UserDTO } })
  getUser(@Param(UserIdDTO) params: { id: string }, @Query("expand") expand?: string) {
    return this.users.getUser(params.id, expand?.split(",") ?? [])
  }

  @Post("/", { summary: "Create a user", responses: { 201: UserDTO } })
  @Use(rateLimit({ limit: 10, window: "1m" }), transaction())
  create(@Body(CreateUserDTO) input: CreateUser, @Ctx() ctx: RequestContext) {
    ctx.logger.info("creating user", { email: input.email })
    return this.users.create(input)
  }
}
```

Register the controller in the module's `controllers` array — never in `providers`, never in
`exports`.

### Functional form

```ts
// src/modules/users/user-routes.ts
import { createRouter, handler, rateLimit, transaction, validate } from "@latticejs/http"
import { UserService } from "./user-service.js"
import { CreateUserDTO, ExpandDTO, UserDTO, UserIdDTO } from "./user-dto.js"

export const userRoutes = createRouter({
  prefix: "/users",
  services: { users: UserService },
  tags: ["users"],
})

userRoutes.get(
  "/:id",
  validate({ params: UserIdDTO, query: ExpandDTO }),
  handler(async ({ params, query, services }) => services.users.getUser(params.id, query.expand),
    { responses: { 200: UserDTO } }),
)

userRoutes.post(
  "/",
  rateLimit({ limit: 10, window: "1m" }),
  transaction(),
  validate({ body: CreateUserDTO }),
  handler(async ({ body, services, ctx }) => {
    ctx.logger.info("creating user", { email: body.email })
    return services.users.create(body)
  }, { status: 201, responses: { 201: UserDTO } }),
)
```

`services` is a typed facade over `ctx.container` restricted to the declared tokens, and it obeys
module visibility — a token the module does not import is a bootstrap error, not a runtime
`undefined`.

## Step 3 — Bind params, query and body correctly

| Need | Decorator | Functional |
| --- | --- | --- |
| One path param, raw string | `@Param("id") id: string` | `validate({ params })` → `params.id` |
| Whole params object, validated | `@Param(UserIdDTO) params: …` | `validate({ params: UserIdDTO })` |
| One query value | `@Query("expand") expand?: string` | `validate({ query })` → `query.expand` |
| Validated body | `@Body(CreateUserDTO) input: CreateUser` | `validate({ body: CreateUserDTO })` |
| Request context | `@Ctx() ctx: RequestContext` | `handler(({ ctx }) => …)` |
| Raw response | `@Res() res: LatticeResponse` | `handler(({ res }) => …)` |

Binding `@Res()` sets `manualResponse: true` and **disables serialization** for that route. Do not
use it unless you are streaming; use `stream()`, `file()` or `sse()` instead.

`ctx.input` is frozen at the end of the validation stage. Do not mutate it.

## Step 4 — Attach pipeline stages, in the right way

The canonical order is a property of the framework, not of decorator typography:

```text
context → auth → authz → validation → rate limit → transaction → handler → serialization → response
```

`rateLimit()` and `transaction()` are **hoisted** to their canonical positions no matter where you
write them, so order your `@Use(...)` list for readability, not for effect.

| Need | Attach | Where |
| --- | --- | --- |
| Authentication | the app's auth stage in a shared `pipeline({ before: [...] })` | global / `HttpModule.configure({ use })` |
| Authorization | `@Guard(OwnsOrderGuard)` or `defineGuard({...})` in the stage list | controller or route |
| Validation | a DTO on the binder or `validate({...})` | route — implicit stage |
| Rate limiting | `rateLimit({ limit, window, key })` | route; `at: "pre-auth"` only for IP shedding |
| DB transaction | `transaction()` on writes; `transaction({ propagation: "never" })` to assert a read path | route |
| Result shaping/caching | `defineInterceptor({...})` | route or controller |

A guard returning `false` produces `403 FORBIDDEN`; a guard needing `401` throws
`HttpErrors.unauthorized(...)` or supplies `onDeny`.

Confirm the resolved order — hoisting is never a surprise:

```bash
pnpm lattice routes --verbose
```

## Step 5 — Errors: throw domain errors, never build responses

```ts
// src/modules/users/user-errors.ts
import { AppError } from "@latticejs/core"

export class UserNotFound extends AppError {
  override readonly code = "USER_NOT_FOUND"
  override readonly status = 404
}
```

Throw it from the service. The pipeline serializes the canonical envelope with the live
`requestId`:

```json
{ "error": { "code": "USER_NOT_FOUND", "message": "User not found", "requestId": "req_01J8Z4Q2" } }
```

Rules: error codes are `SCREAMING_SNAKE_CASE` and never change once shipped; `LATTICE_`-prefixed
codes are framework-internal and off-limits to app code; a non-`AppError` throw becomes
`500 INTERNAL_ERROR` with the literal message `"Internal Server Error"` and nothing else on the
wire. Framework mappings you get for free: 400/422 validation, 404 no route, 405 wrong method, 413
payload, 415 media type, 429 rate limit. Do not re-implement any of them in a handler.

## Step 6 — OpenAPI metadata

The document is a pure function of the graph, so metadata belongs on the route, not in a separate
spec file.

| Field | Decorator | Functional |
| --- | --- | --- |
| `operationId` | derived: `UserController.getUser` | `options.name` |
| `summary` / `description` | `@Get(path, { summary, description })` or `@Summary()` | `handler(fn, {...})` route options |
| `tags` | `@Controller(path, { tags })` / `@Tags()` | `createRouter({ tags })` |
| request/response schemas | `@Body(DTO)` / `responses: { 200: DTO }` | `validate({...})` / `handler(fn, { responses })` |
| hide from docs | `@Hidden()` | `options.hidden` |

Regenerate and eyeball. `lattice build` writes `dist/routes.json` and `dist/schemas.json`; the
OpenAPI document is `openapi(app.graph, { info })`, served through
`openapiRoutes({ path: "/openapi.json", document })`:

```bash
pnpm lattice build
jq '.[] | select(.id=="route:GET /users/:id") | {schemas, openapi}' dist/routes.json
pnpm lattice routes            # SCHEMAS column must not read "—"
```

A route with no response schema triggers `http/undocumented-route`; a body route with no request
schema triggers `http/missing-validation`. Both are warnings you fix, not suppress.

## Step 7 — Write the integration test

Every route ships with one. `listen: false` is the default — no socket is bound, so the suite stays
under 40 ms per boot.

```ts
// test/users/create-user.test.ts
import { expect, it } from "vitest"
import { createTestApp, override } from "@latticejs/core/testing"
import { httpTestClient } from "@latticejs/http/testing"
import { AppModule } from "../../src/app-module.js"
import { UserRepository } from "../../src/modules/users/user-repository.js"
import { InMemoryUserRepository } from "../support/in-memory-user-repository.js"

it("creates a user and returns only the fields in UserDTO", async () => {
  const app = await createTestApp(AppModule, {
    overrides: [override(UserRepository).useClass(InMemoryUserRepository)],
  })
  const client = httpTestClient(app)

  const res = await client.post("/users").json({ name: "Avijit", email: "a@example.com" })

  expect(res.status).toBe(201)
  expect(res.body).toMatchObject({ name: "Avijit", email: "a@example.com" })
  expect(res.body).not.toHaveProperty("passwordHash")
  await app.close()
})

it("rejects an invalid body with an aggregated 422", async () => {
  const app = await createTestApp(AppModule)
  const res = await httpTestClient(app).post("/users").json({ name: "A", email: "nope" })

  expect(res.status).toBe(422)
  expect(res.body.error.code).toBe("VALIDATION_FAILED")
  expect(res.body.error.details.issues.map((i: { path: string }) => i.path))
    .toEqual(["name", "email"])
  await app.close()
})
```

Minimum coverage per route: one happy path asserting the serialized shape, one validation failure
asserting the aggregated 422/400, one authorization failure if a guard is attached, and — for a
route with `transaction()` — one rollback test proving no event was published.

## Checklist

- [ ] Request and response DTOs declared and **named**; response schema present on every non-204 route.
- [ ] Controller listed in the module's `controllers`, not `providers`, not `exports`.
- [ ] Path uses the documented syntax (`:id`, `:id(\d+)`, trailing `:slug?`, trailing `*rest`); no
      duplicate or conflicting param names across sibling routes.
- [ ] Handler contains no parsing, no status codes, no response construction — it returns a value.
- [ ] Domain failures throw an `AppError` subclass with a stable `SCREAMING_SNAKE_CASE` code.
- [ ] Write routes carry `transaction()`; hot public routes carry `rateLimit()`.
- [ ] `summary` and `tags` set; `pnpm lattice routes --verbose` shows the expected stage order.
- [ ] `pnpm lattice doctor` clean of `http/route-conflict`, `http/undocumented-route`,
      `http/missing-validation`.
- [ ] Integration tests as above; `await app.close()` in each.
- [ ] Changed a shipped route's DTO? That is a breaking change — see
      [`lattice-add-dto`](../lattice-add-dto/SKILL.md) and add a changeset.

Related: [`lattice-add-dto`](../lattice-add-dto/SKILL.md) ·
[`lattice-add-module`](../lattice-add-module/SKILL.md) ·
[HTTP pipeline guide](../../../docs/guides/http-pipeline.md)
