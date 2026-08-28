---
title: Writing a simple HTTP server, properly
description: From an empty directory to a typed, validated, testable HTTP service — and an honest look at what each layer is actually buying you.
date: 2026-08-25
series: From zero to production
part: 1
tags: http, contracts, testing, getting-started
---

# Writing a simple HTTP server, properly

Most "build an API" tutorials stop at the point where a route returns JSON. That is about
15% of the work and none of the interesting parts. This walkthrough goes from an empty
directory to a service with typed contracts, dependency injection, error handling and
tests — and, more importantly, explains what each of those layers is buying you, so you
can decide when to skip one.

We will build a small bookmarking API. It is deliberately mundane: the point is the
scaffolding, not the domain.

## 1. What we are actually building

A service with four endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/bookmarks` | List, with pagination |
| `GET` | `/bookmarks/:id` | Fetch one |
| `POST` | `/bookmarks` | Create, with validation |
| `DELETE` | `/bookmarks/:id` | Remove |

By the end it will validate every input, strip undeclared fields from every output,
report errors in one consistent shape, expose health probes, and come with tests that
exercise a real server over a real port.

## 2. The empty directory

```bash
mkdir bookmarks && cd bookmarks
npm init -y
npm install latticejs
npm install -D typescript @types/node vitest
npx tsc --init
```

Three things matter in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true
  }
}
```

`strict` is not optional here. Half of what a framework gives you is type information, and
without `strict` the compiler will accept `undefined` flowing into places that will throw
at 3am.

## 3. The smallest server that works

```ts
import { Application, Module } from "@latticejs/core"
import { HttpModule, routes } from "@latticejs/http"

const api = routes("/bookmarks").get("/", () => [{ id: "1", url: "https://example.com" }])

@Module({ name: "app", imports: [HttpModule.forRoot({ routes: [api], port: 3000 })] })
class AppModule {}

const app = await Application.create(AppModule)
await app.listen()
```

That is a complete, running service: `node --experimental-strip-types src/main.ts` and
`curl localhost:3000/bookmarks` returns JSON. No decorators yet, no classes, no build
step. Worth pausing on — a framework that cannot express the trivial case without
ceremony will not stay out of your way in the hard ones.

## 4. Why a module at all

The obvious objection to the code above is the `@Module` wrapper. Why not just a router?

Because the module is what makes everything later possible. It is the unit that declares
what exists, what is shared, and what is private. When your service grows a database
connection, a cache, three background workers and a per-customer configuration, the module
boundary is what stops all of it from becoming one global namespace.

You do not need that on day one. You need it on day ninety, and retrofitting it is
painful, so the framework asks for six lines up front.

## 5. Adding a service

Handlers should not contain business logic. They translate HTTP into a call and a call into
HTTP; everything in between belongs somewhere testable without a socket.

```ts
import { Injectable } from "@latticejs/core"

@Injectable()
export class BookmarkService {
  readonly #items = new Map<string, Bookmark>()

  list(): Bookmark[] {
    return [...this.#items.values()]
  }

  find(id: string): Bookmark | undefined {
    return this.#items.get(id)
  }

  create(input: CreateBookmark): Bookmark {
    const bookmark = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...input }
    this.#items.set(bookmark.id, bookmark)
    return bookmark
  }
}
```

An in-memory `Map` is a perfectly good first implementation. It is also a boundary you can
replace with Postgres later without touching a single handler.

## 6. Dependency injection without the mystery

Register the service on the module and ask for it in a controller:

```ts
@Module({
  name: "bookmarks",
  providers: [BookmarkService],
  controllers: [BookmarkController],
})
class BookmarkModule {}
```

The container constructs `BookmarkService` once and hands the same instance to anything
that asks. That is all "singleton scope" means.

What DI is actually for is not decoupling for its own sake — it is that your tests can
substitute an implementation without the code under test knowing. We will use that in
section 27.

## 7. Declaring dependencies without parameter decorators

LatticeJS uses standard TC39 decorators, which have no parameter decorators. There is no
`@Inject(Foo)` on a constructor argument, because the language does not have that hook.

Dependencies are declared at one of three sites instead:

```ts
@Injectable({ deps: [Database] })
class A { constructor(private db: Database) {} }

class B { static deps = [Database]; constructor(private db: Database) {} }

defineService({ name: "C", inject: [Database], factory: (db) => new C(db) })
```

This looks like a limitation and reads like one the first time. In practice it removes
`reflect-metadata` from your dependency tree, removes `emitDecoratorMetadata` from your
build, and makes the dependency list something you can see without inferring it from
types.

## 8. The first controller

```ts
import { Controller, Get } from "@latticejs/http"

@Controller("/bookmarks")
export class BookmarkController {
  static deps = [BookmarkService]
  constructor(private readonly bookmarks: BookmarkService) {}

  @Get("/")
  list() {
    return this.bookmarks.list()
  }
}
```

Return a value and it is serialized. Throw and it becomes an error response. There is no
`res.json()` to forget.

## 9. Route parameters

```ts
@Get("/:id")
find(ctx: HttpContext) {
  const bookmark = this.bookmarks.find(ctx.request.params.id)
  if (bookmark === undefined) throw new NotFound(`No bookmark ${ctx.request.params.id}`)
  return bookmark
}
```

`:id` is a named capture. The router matches static segments before parameters before
wildcards, so a literal `/bookmarks/recent` route will always beat `/bookmarks/:id` no
matter which order you registered them in.

## 10. Why routing is a tree, not a list

A router that tests each route in turn costs you time proportional to the number of
routes. LatticeJS compiles routes into a radix tree: a prefix tree with single-child chains
collapsed.

The practical consequence is that matching costs the length of the URL, not the size of
the route table. Twenty routes and two thousand routes resolve a given path in the same
time. You will not notice this at twenty. You will at two thousand, and by then changing
routers is a migration.

## 11. Contracts: the first real leverage

Here is where the framework starts earning its place. Declare the shape of a request and a
response once:

```ts
import { dto, string, url, iso } from "@latticejs/data"

export const CreateBookmark = dto(
  { url: url(), title: string().min(1).max(200), tags: string().array().optional() },
  { name: "CreateBookmark" },
)

export const Bookmark = dto(
  { id: uuid(), url: url(), title: string(), createdAt: iso(), tags: string().array() },
  { name: "Bookmark" },
)
```

That single declaration gives you the runtime validator, the TypeScript type, a JSON
Schema document, an OpenAPI fragment, and a serializer. Five artifacts that would
otherwise drift apart.

## 12. Attaching a contract to a route

```ts
@Post("/")
@Contract({ body: CreateBookmark, response: Bookmark })
create(ctx: ContractContext<{ body: typeof CreateBookmark }>) {
  return this.bookmarks.create(ctx.request.body)
}
```

`ctx.request.body` is now typed as `{ url: string; title: string; tags?: string[] }`. Not
cast — inferred from the same object that validates at runtime. The type and the check
cannot disagree, because they are the same declaration.

## 13. What a validation failure looks like

Post `{ "url": "not-a-url", "title": "" }` and you get a 422 with every problem listed:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request body failed validation.",
    "issues": [
      { "path": "url", "message": "Expected a valid URL." },
      { "path": "title", "message": "Expected at least 1 character." }
    ]
  },
  "requestId": "req_8f2c1a94"
}
```

Every issue, not the first. A client fixing a form should not have to submit five times to
discover five problems — that is a design decision, and it costs a full walk of the payload
on every request. Worth it.

## 14. Response contracts strip, they do not reject

The response contract does something subtly different from the request contract: it
**removes** fields you did not declare.

```ts
create(): unknown {
  return { ...bookmark, internalScore: 0.93 }   // internalScore never reaches the client
}
```

This is the cheapest data-exposure prevention you will ever deploy. The day someone adds
`passwordHash` to a user object, the response contract is what keeps it out of the API.

## 15. Errors as values

```ts
import { BadRequest, Conflict, NotFound } from "@latticejs/http"

if (existing !== undefined) throw new Conflict("That URL is already bookmarked.")
```

Every framework error carries a status, a stable machine-readable code, and an optional
`details` object. Unhandled errors become a 500 with a request id and are logged with a
stack; expected ones become exactly what you threw. The client sees one response shape
either way, which is what makes client error handling writable.

## 16. Never invent a second error shape

The most common mistake in a growing API is a second error format: one from the framework,
one that a well-meaning handler returns by hand.

```ts
// Don't.
return { ok: false, error: "not found" }
```

Now every consumer needs two code paths. Throw the framework error and there is one shape,
forever.

## 17. The request pipeline

Middleware in LatticeJS are *stages*, composed once at bootstrap rather than per request:

```ts
HttpModule.forRoot({
  requestId: { header: "x-request-id" },
  requestLogger: { level: "info" },
  security: true,
  cors: { origin: ["https://app.example.com"] },
  bodyParser: { limit: "1mb" },
  compression: { threshold: 1024 },
  timeout: { ms: 10_000 },
})
```

These are the batteries. You are not assembling a pipeline from eleven packages with
eleven release cadences; you are switching on the ones you want.

## 18. Order matters, and it is not yours to choose

Stage order is fixed by the framework: request id before logging (so logs carry it), body
parsing before validation, compression after the response exists. Letting applications
reorder these produces subtle, unreproducible bugs — a logger that sometimes has a request
id, a compressor that sometimes runs before the body.

Your own stages append after the built-ins, where ordering ambiguity cannot hurt.

## 19. Adding your own stage

```ts
const timing: NamedStage = {
  name: "timing",
  handle: async (ctx, next) => {
    const started = performance.now()
    const result = await next()
    ctx.response.header("server-timing", `app;dur=${(performance.now() - started).toFixed(1)}`)
    return result
  },
}

HttpModule.forRoot({ use: [timing] })
```

A stage is a function that receives the context and the rest of the pipeline. That is the
entire contract.

## 20. The context object

`ctx` carries the request, the response, correlation ids, the logger, the DI scope, an
abort signal and a free-form `state` map. The same shape appears in event handlers,
workflow steps and queue jobs — which is what lets a service be called from any of them
without changing signature.

Most of it is lazy. The child logger, the state map and the abort controller are built on
first access, because most requests touch none of them.

## 21. Structured logging that correlates

```ts
ctx.logger.info("bookmark created", { bookmarkId: bookmark.id })
```

The logger is already scoped to the request: `requestId`, `traceId` and `spanId` are
attached without you passing anything. When a customer sends you a request id from a
failed call, one grep gives you every line that request produced.

## 22. Health probes you did not write

```ts
@Injectable()
class BookmarkService {
  onHealthCheck(): boolean {
    return this.#items instanceof Map
  }
}
```

Any provider can implement `onHealthCheck`. `/health`, `/health/live` and `/health/ready`
aggregate them with a per-check timeout, and readiness flips false during shutdown so a
load balancer stops sending traffic before the process starts refusing it.

## 23. Graceful shutdown

```ts
const app = await Application.create(AppModule, { shutdownHooks: true })
```

On `SIGTERM`: stop accepting connections, wait for in-flight requests up to a bounded
grace period, run every `onApplicationShutdown` hook in reverse dependency order, exit.

Bounded is the important word. A deploy that hangs forever on one stuck handler is worse
than a few dropped responses.

## 24. Configuration, typed

```ts
const config = defineConfig({
  port: number().default(3000),
  databaseUrl: url(),
  logLevel: enums(["debug", "info", "warn", "error"]).default("info"),
})
```

Config is validated at boot from layered sources (defaults, file, environment). A missing
`DATABASE_URL` fails at startup with a message naming the variable — not at the first
request that happens to need it.

## 25. What the graph knows

```bash
npx lattice graph
```

```text
module:app
+- module:bookmarks
|  +- provider:bookmarks/BookmarkService   singleton  public
|  +- controller:bookmarks/BookmarkController
|     +- route:GET /bookmarks              -> Bookmark[]
|     +- route:GET /bookmarks/:id          -> Bookmark
|     +- route:POST /bookmarks             CreateBookmark -> Bookmark
+- module:http                             internal
```

This is not a pretty-printer over your source. It is the actual structure the container
wires from, the router compiles from, and OpenAPI is generated from — which is why it
cannot be out of date.

## 26. Generating OpenAPI you did not maintain

```bash
npx lattice openapi > openapi.json
```

The document is assembled from live routes and their contracts. There is no second
description of your API to keep in sync, because there is no second description.

## 27. Testing against a real server

```ts
import { createTestServer } from "@latticejs/http"

const server = await createTestServer(AppModule, {
  overrides: [{ provide: BookmarkService, useValue: new FakeBookmarks() }],
})

const response = await server.fetch("/bookmarks", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: "https://example.com", title: "Example" }),
})

expect(response.status).toBe(201)
```

A real application, on a real port, with one provider swapped. Not a mocked router, not a
simulated request object — the thing that will run in production, with a seam where you
need one.

## 28. What to test, and what not to

Test the boundaries: does invalid input produce a 422 with the right issues, does a missing
record produce a 404, does the response contract strip what it should. These are the things
that break when someone refactors.

Do not test that the framework routes `/bookmarks/:id` correctly. That is the framework's
test suite's job, and duplicating it just makes your suite slower.

## 29. The functional API, if you prefer it

Everything above works without decorators:

```ts
const api = routes("/bookmarks")
  .get("/", (ctx) => ctx.container.resolve(BookmarkService).then((s) => s.list()))
  .post("/", { body: CreateBookmark, response: Bookmark }, (ctx) => /* … */)
```

Both styles produce structurally identical graph nodes. This is not a compatibility
shim — it is a first-class second API, and the parity is enforced by tests. Teams that
dislike decorators are not second-class citizens.

## 30. Measuring what it costs

```bash
npx lattice bench
```

The framework overhead over raw `node:http` for the same work is measured and published
rather than asserted. On a reference machine it is around 14% on a 2 KB JSON payload —
and the benchmark prints the budget on every run, including the runs that miss it.

Know the number for your own hardware before you argue about it.

## 31. What we did not do

We have no database, no authentication, no rate limiting, no observability beyond logs,
and no deployment story. The service would fall over the moment two people used it
seriously.

That is deliberate. Everything so far is the part that is genuinely simple, and pretending
otherwise is how tutorials mislead people.

## 32. The shape of what is left

Part two takes exactly this service and makes it production-worthy: a real database with
transactions, authentication, rate limiting, caching, structured observability, migrations,
containerization and a deployment pipeline — plus the failure modes each one introduces.

## 33. The one idea worth keeping

If you take a single thing from this post, take this: **the framework's value is not that
it routes requests.** Anything can route requests in twenty lines.

Its value is that your modules, providers, routes and contracts all become one structure
you can inspect, validate, document, diff and test — so that on day ninety, when someone
asks "what does this service expose and what does it depend on?", the answer is a command
rather than an afternoon.
