# Contracts and DTO Validation

Define a schema once using `dto()` in `latticejs-data` to obtain static TypeScript type inference (`Infer<>`), zero-dependency runtime input parsing, allowlist response serialization, JSON Schema 2020-12 emission, OpenAPI 3.1 fragments, and AsyncAPI 3.0 payload schemas.

**Package:** `latticejs-data` · **Decision:** [ADR-0006](../adr/0006-own-schema-core-with-standard-schema-bridge.md)

---

## 1. Zero-Dependency Schema Core (`dto()`)

```ts
import { boolean, coerce, dto, optional, string, uuid } from "latticejs-data"

export const CreateOrderDto = dto(
  {
    customerId: uuid(),
    sku: string({ minLength: 2, maxLength: 64 }),
    quantity: coerce.number({ min: 1, max: 100 }),
    expedited: optional(boolean()),
  },
  { name: "CreateOrder" },
)
```

Attaching `CreateOrderDto` to an HTTP controller route via `@Contract({ params, query, body, response })`:
1. Validates inbound HTTP params, query strings, and JSON bodies automatically before controller methods run.
2. Throws a structured `ValidationError` reporting exact field paths and expected constraints on invalid input (mapped cleanly to `400 Bad Request` / `422 Unprocessable Entity`).
3. Serializes responses through an explicit allowlist when `response` is configured, ensuring accidental internal database columns or secrets are never leaked over JSON responses.

---

## 2. Standard Schema v1 Bridge (Zod, Valibot, ArkType)

Because LatticeJS keeps core dependencies at zero, teams who already standardize on **Zod**, **Valibot**, or **ArkType** do not lose framework ergonomics. Any validator implementing **Standard Schema v1** (`~standard`) plugs straight into `@Contract()` alongside native `dto()` definitions:

```ts
import { z } from "zod"
import { Controller, Contract, Post } from "latticejs-http"

const WebhookPayload = z.object({
  eventId: z.string().uuid(),
  amountCents: z.number().int().positive(),
})

@Controller("/webhooks")
export class WebhookController {
  @Post("/stripe")
  @Contract({ body: WebhookPayload })
  receive(ctx: { request: { body: z.infer<typeof WebhookPayload> } }) {
    return { accepted: ctx.request.body.eventId }
  }
}
```

---

## 3. OpenAPI 3.1 & AsyncAPI 3.0 Projection

Both native `dto()` fields and bridged schemas expose JSON Schema descriptors via `toOpenApi()` and `componentRef()`, letting `lattice openapi` and `lattice asyncapi` emit named schema components automatically.
