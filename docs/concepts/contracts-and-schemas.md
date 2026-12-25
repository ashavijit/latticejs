# Contracts and DTO Validation

Define a schema once with `dto()` to get full TypeScript inference, zero-dep runtime validation, allowlisted response serialization, and OpenAPI 3.1 / AsyncAPI 3.0 schemas.

**Package:** `latticejs-data` · **Decision:** [ADR-0006](../adr/0006-own-schema-core-with-standard-schema-bridge.md)

---

## Zero-dependency schema core

```ts
import { dto, number, string, uuid } from "latticejs-data"

export const CreateOrderDto = dto(
  {
    customerId: uuid(),
    sku: string(),
    quantity: number(),
  },
  { name: "CreateOrder" },
)
```

Attaching `CreateOrderDto` to `@Contract({ body: CreateOrderDto, response: OrderDto })` enforces:

1. Invalid payloads fail immediately with `ValidationError` containing structured path diagnostics.
2. Unexpected response properties not present in `response` DTOs can be stripped via allowlist serialization.
3. `toOpenApi()` exports standard JSON Schema 2020-12 / OpenAPI 3.1 definitions automatically.

---

## Standard Schema v1 bridge

Already using **Zod**, **Valibot**, or **ArkType**? Any validator implementing Standard Schema v1 integrates directly inside `@Contract()` without forcing any core runtime dependency onto users who don't need it.
