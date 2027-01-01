# Routing, Pipeline & Middleware

`latticejs-http` handles inbound HTTP requests through a compiled **compressed radix tree** (`RadixTree`) paired with an 11-stage composable execution pipeline. Every route contributes a `RouteNode` into `ApplicationGraph`, guaranteeing that routing behavior, parameter extraction, validation, and OpenAPI docs stay synchronized.

## Dual Route Authoring: Decorators & `RouteBuilder`

Both decorated controllers and functional route builders compile down to identical `CompiledRoute` records inside `Router`. You can mix both styles cleanly in one application.

### Decorator Style (`@Controller` + Method Decorators)

```ts
import { Scope } from "latticejs-core"
import {
  Contract,
  type ContractContext,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Use,
  rateLimit,
} from "latticejs-http"
import { CreateItemDto, ItemDto, ItemParamsDto, UpdateItemDto } from "./items.dto.js"
import { ItemsService } from "./items.service.js"

@Controller("/items", { scope: Scope.Request })
@Use(rateLimit({ limit: 120, windowMs: 60_000 }))
export class ItemsController {
  static deps = [ItemsService]

  constructor(private readonly items: ItemsService) {}

  @Post()
  @HttpCode(201)
  @Contract({ body: CreateItemDto, response: ItemDto })
  create(ctx: ContractContext<{ body: typeof CreateItemDto }>) {
    return this.items.create(ctx.request.body)
  }

  @Get("/:id")
  @Contract({ params: ItemParamsDto, response: ItemDto })
  getOne(ctx: ContractContext<{ params: typeof ItemParamsDto }>) {
    return this.items.findOrThrow(ctx.request.params.id)
  }

  @Patch("/:id")
  @Contract({ params: ItemParamsDto, body: UpdateItemDto, response: ItemDto })
  update(ctx: ContractContext<{ params: typeof ItemParamsDto; body: typeof UpdateItemDto }>) {
    return this.items.update(ctx.request.params.id, ctx.request.body)
  }

  @Delete("/:id")
  @HttpCode(204)
  remove(ctx: ContractContext<{ params: typeof ItemParamsDto }>) {
    return this.items.remove(ctx.request.params.id)
  }
}
```

### Functional Style (`routes()` Builder)

Register functional routes directly in `HttpModule.forRoot({ routes: [healthExtras, itemRoutes] })`:

```ts
import { routes, rateLimit } from "latticejs-http"
import { CreateItemDto, ItemDto } from "./items.dto.js"

export const publicRoutes = routes("/public")
  .use(rateLimit({ limit: 60, windowMs: 60_000 }))
  .get("/ping", () => ({ ok: true }))
  .post(
    "/feedback",
    { body: CreateItemDto, response: ItemDto },
    async (ctx) => {
      const svc = await ctx.container.resolve(FeedbackService)
      return svc.submit(ctx.request.body)
    },
    { statusCode: 201 },
  )
```

## Radix Tree Path Matching Rules

`RadixTree` (`packages/http/src/router/radix-tree.ts`) matches paths in O(path-length) without regex allocations per route:

1. **Static segments** (`/users/profile`) win over parameterized and wildcard segments at every trie level.
2. **Named parameters** (`/users/:id`) extract URL-decoded values into `ctx.request.params`.
3. **Wildcard catch-all** (`/files/*`) captures remaining path segments cleanly.
4. **Method awareness (`405 Method Not Allowed`):** When a path matches but the HTTP method differs, Lattice returns `405` with an accurate `Allow` response header automatically.
5. **Startup conflict detection:** Overlapping conflicting route patterns fail fast during route compilation with `LatticeErrorCode.ROUTE_CONFLICT`.

## The 11-Stage Execution Pipeline

Inbound requests flow through a fixed-shape `compose(stages)` onion pipeline configured via `HttpModule.forRoot(options)`. Any global stage can be configured with options or explicitly disabled (`stage: false`):

| Order | Stage Factory | Purpose & Key Options |
| --- | --- | --- |
| 1 | `requestId` | Generates/forwards `x-request-id` + W3C traceparent correlation into `AsyncLocalStorage` |
| 2 | `requestLogger` | Structured NDJSON/pretty request timing logs (`level`, `redact`, `skip`) |
| 3 | `securityHeaders` | Sets CSP, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy` |
| 4 | `cors` | Preflight `OPTIONS` handling, `origin` allowlist / predicate, `credentials`, `maxAge` |
| 5 | `rateLimit` | Fixed/sliding token bucket (`limit`, `windowMs`, custom `store`, `keyBy`) with `429 Retry-After` |
| 6 | `timeout` | Aborts stalled handlers cleanly via `AbortSignal` (`timeoutMs`) returning `408 Request Timeout` |
| 7 | `tenancy` | Resolves `Tenant`, checks registry status, opens LRU `TenantScopeManager` scope |
| 8 | `cookies` | Parses Cookie headers & verifies/signs cookies (`signValue`, `verifyValue`, `secret`) |
| 9 | `bodyParser` | Reads JSON/text/form bodies with byte ceiling enforcement (`limit`, `PayloadTooLarge`) |
| 10 | `compression` | Negotiates `br` / `gzip` / `deflate` encoding above byte threshold (`threshold`, `encoding`) |
| 11 | `etag` | Computes strong/weak ETags and short-circuits unchanged reads with `304 Not Modified` |
| + | Route Stages | `@Use(...)`, `@Contract(...)` (`validate`), and controller/handler invocation |

## Writing Custom Middleware (`NamedStage`)

Create deterministic middleware anywhere using `named(name, stage)`:

```ts
import { named, Unauthorized } from "latticejs-http"

export const requireApiKey = (expectedKey: string) =>
  named("require-api-key", async (ctx, next) => {
    const provided = ctx.request.headers["x-api-key"]
    if (provided !== expectedKey) {
      throw new Unauthorized("Invalid API key")
    }
    ctx.state.set("authMethod", "api-key")
    return next()
  })
```

Attach it globally in `HttpModule.forRoot({ use: [requireApiKey(key)] })`, per-controller with `@Use(requireApiKey(key))`, or per-method above specific routes. Return values from handlers are automatically serialized (`object`/`array` -> JSON, `string` -> text, `Buffer`/`Uint8Array` -> `application/octet-stream`, `undefined` -> `204` / configured `@HttpCode`), while returning `ctx.response` bypasses automatic serialization for streaming responses.

## Related Reading

- [Contracts, DTOs & Schemas](/docs/concepts/contracts-and-schemas) — How `@Contract` runs right before your handler.
- [Testing & Security Hardening](/docs/concepts/testing-and-hardening) — Understanding default body bounds, security headers, and slow-client protection.
- [API Reference: `latticejs-http`](/docs/packages/http) — Complete middleware option signatures and HTTP error classes.
