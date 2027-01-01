# Contracts, DTOs & Schemas

In LatticeJS, request validation, TypeScript inference, response stripping, and OpenAPI/AsyncAPI schema generation come from a single declaration: **`dto()`**. Rather than installing third-party reflection packages (`class-validator` + `class-transformer` + Swagger decorators), one schema definition drives every surface simultaneously.

## Declaring Typed DTO Contracts (`dto()`)

`packages/data/src/dto/` exports zero-dependency composable schema builders alongside `dto(shape, options)`:

```ts
import {
  array,
  coerce,
  dto,
  email,
  enums,
  integer,
  type Infer,
  string,
  url,
  uuid,
} from "latticejs-data"

export const CreateOrderDto = dto(
  {
    customerEmail: email().lowercase(),
    plan: enums(["starter", "pro", "enterprise"]),
    quantity: integer().min(1).max(100),
    webhookUrl: url().optional(),
    tags: array(string().trim().min(1)).max(5).default([]),
  },
  {
    name: "CreateOrder",
    strict: true, // Reject unknown extra JSON keys with 422
    description: "Payload accepted by POST /orders",
  },
)

export const ListOrdersQueryDto = dto(
  {
    limit: coerce.number().int().min(1).max(100).default(25),
    activeOnly: coerce.boolean().optional(),
  },
  { name: "ListOrdersQuery" },
)

export type CreateOrderInput = Infer<typeof CreateOrderDto>
export type ListOrdersQuery = Infer<typeof ListOrdersQueryDto>
```

### Key Primitives and Combinators

- **Primitives:** `string()`, `number()`, `integer()`, `boolean()`, `date()`, `email()`, `uuid()`, `url()`, `literal(value)`, `enums([...])`, `unknown()`, `never()`.
- **String refinements:** `.min(n)`, `.max(n)`, `.length(n)`, `.nonempty()`, `.pattern(regex)`, `.trim()`, `.lowercase()`.
- **Modifiers:** `.optional()`, `.nullable()`, `.default(valueOrFn)`, `.describe(text)`.
- **Coercion helpers (`coerce`):** `coerce.string()`, `coerce.number()`, `coerce.boolean()`, `coerce.date()` convert query parameters and headers cleanly (`"42" -> 42`, `"true" -> true`) without altering strict JSON body parsing.
- **Combinators:** `object(shape, { unknownKeys })`, `array(item, { min, max })`, `record(keySchema, valueSchema)`, `tuple([...])`, `union([...])`, `lazy(() => Schema)`.

## Wiring Contracts to HTTP Routes

Attach `params`, `query`, `body`, and `response` schemas with `@Contract(...)` (or the contract argument of `routes().post(...)`):

```ts
import { Contract, type ContractContext, Controller, Get, Post } from "latticejs-http"
import { CreateOrderDto, ListOrdersQueryDto, OrderDto, OrderParamsDto } from "./orders.dto.js"

@Controller("/orders")
export class OrdersController {
  static deps = [OrdersService]
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @Contract({ query: ListOrdersQueryDto, response: array(OrderDto) })
  list(ctx: ContractContext<{ query: typeof ListOrdersQueryDto }>) {
    // ctx.request.query.limit is guaranteed number (default 25)
    return this.orders.findMany(ctx.request.query)
  }

  @Post()
  @Contract({ body: CreateOrderDto, response: OrderDto })
  create(ctx: ContractContext<{ body: typeof CreateOrderDto }>) {
    // Unknown keys and invalid types fail with HTTP 422 before entering this method
    return this.orders.create(ctx.request.body)
  }
}
```

### Request Validation & Response Stripping

1. **Single-pass merged validation:** `validate(contract)` checks `params`, `query`, and `body` together and collects all issues with dot-prefixed paths (`"body.customerEmail"`, `"query.limit"`) into a single `ValidationError` (`422 Unprocessable Entity`, `code: "LATTICE_VALIDATION_FAILED"`).
2. **Automatic response field stripping:** When `contract.response` is declared, Lattice serializes the return value through `contract.response.serialize(data)`, stripping undeclared internal database columns (such as `passwordHash` or internal audit flags) before bytes hit the socket.
3. **JSON Schema & OpenAPI:** Every named DTO (`dto(..., { name: "Order" })`) automatically registers as `#/components/schemas/Order` in OpenAPI 3.1 (`buildOpenApiDocument`) and AsyncAPI 3.0 (`buildAsyncApiDocument`).

## Standard Schema v1 Bridge (Zod, Valibot, ArkType)

Prefer Zod v3.24+, Valibot v1+, or ArkType for domain validation? Wrap any spec-compliant Standard Schema v1 validator with `fromStandardSchema()` without rewriting existing schemas:

```ts
import { z } from "zod"
import { fromStandardSchema } from "latticejs-data"
import { Contract, type ContractContext, Controller, Post } from "latticejs-http"

const ZodCustomer = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
})

const CustomerSchema = fromStandardSchema(ZodCustomer, { name: "ZodCustomer" })

@Controller("/customers")
export class CustomersController {
  @Post()
  @Contract({ body: CustomerSchema })
  upsert(ctx: ContractContext<{ body: typeof CustomerSchema }>) {
    return ctx.request.body
  }
}
```

`isStandardSchema(value)` inspects `~standard.version === 1` automatically inside `validate()`, so you can mix native `dto()` schemas and Standard Schema validators inside the same `@Contract()` definition.

## Structured Issue Codes & Custom Schema Validators

Every validation failure across `params`, `query`, and `body` collects uniform `Issue` objects keyed by `IssueCode` (`packages/data/src/dto/types.ts`):

| `IssueCode` | Constant | Meaning |
| --- | --- | --- |
| `"required"` | `IssueCode.REQUIRED` | Non-optional field missing or `undefined` |
| `"invalid_type"` | `IssueCode.INVALID_TYPE` | Runtime JS type mismatch (carries `expected` / `received`) |
| `"too_small"` | `IssueCode.TOO_SMALL` | Below `min()` length/count/value |
| `"too_large"` | `IssueCode.TOO_LARGE` | Above `max()` length/count/value |
| `"invalid_format"` | `IssueCode.INVALID_FORMAT` | Regex or format mismatch (`email`, `uuid`, `url`, `iso-date`) |
| `"invalid_value"` | `IssueCode.INVALID_VALUE` | Literal or `enums()` mismatch |
| `"unknown_key"` | `IssueCode.UNKNOWN_KEY` | Undeclared key rejected by `strict: true` |
| `"no_match"` | `IssueCode.NO_MATCH` | No member of `union([...])` matched |
| `"custom"` | `IssueCode.CUSTOM` | Domain rule added via `createSchema()` / `.refine()` |

Build reusable custom primitive contracts via `createSchema()` when encoding domain invariants such as currency codes or checksums:

```ts
import { createSchema, INVALID, IssueCode } from "latticejs-data"

export const CurrencyCode = createSchema<string>({
  kind: "string",
  jsonSchema: () => ({ type: "string", pattern: "^[A-Z]{3}$" }),
  check: (value, ctx) => {
    if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) {
      ctx.fail(IssueCode.INVALID_FORMAT, "Expected 3-letter uppercase ISO 4217 currency code")
      return INVALID
    }
    return value
  },
})
```

### Safe Response Evolution with `.serialize()`

Because `RouteContract.response` executes `contract.response.serialize(data)` on valid payloads, adding internal fields (e.g., `internalCostCents`, `riskScore`) to repository rows in future migrations cannot accidentally serialize private columns to API consumers as long as the response DTO stays explicit. Enable `validateResponse: true` in `@Contract(contract, { validateResponse: true })` during contract-compliance testing if you want server responses returning invalid shapes to throw `500` loudly in staging suites.

## Troubleshooting Common Validation Issues

- **Why did `GET /items?limit=10` fail with `"Expected a number, received string"`?** HTTP query values arrive as strings. Use `coerce.number().int()` instead of `integer()` on `query` and `params` DTOs.
- **Why did extra fields survive in JSON responses?** Attach `response: YourDto` inside `@Contract({ ... })` or call `YourDto.deserialize(obj)` manually when outside HTTP routes.

## Related Reading

- [OpenAPI 3.1 & AsyncAPI 3.0](/docs/guides/openapi-and-asyncapi) — How DTOs emit component `$ref` schemas automatically.
- [Routing, Pipeline & Middleware](/docs/concepts/routing-and-pipeline) — Order of execution between `bodyParser`, `validate`, and handlers.
- [API Reference: `latticejs-data`](/docs/packages/data) — Full primitive, combinator, and error type reference.
