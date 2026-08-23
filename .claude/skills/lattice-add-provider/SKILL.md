---
name: lattice-add-provider
description: Use when adding a service, provider, repository, gateway, client, adapter wrapper or any injectable to a LatticeJS package or app, or when changing an existing provider's token, scope or exports. Triggers on "add a service", "new provider", "make this injectable", "register UserService", "which DI token", "what scope should this be", "@Injectable", "defineService", "static deps", "@Inject", "token()", "scope widening", "LATTICE_SCOPE_VIOLATION", "LATTICE_UNKNOWN_TOKEN", "LATTICE_DUPLICATE_PROVIDER". Walks token choice, scope choice, both authoring forms, module registration, the export/visibility decision, the resulting graph nodes, and the tests that must ship with it.
---

# Add a provider to LatticeJS

Follow the steps in order. Do not skip step 2 — the scope decision is the one that fails at
bootstrap if you get it wrong.

Read first if unfamiliar: [`docs/packages/core.md`](../../../docs/packages/core.md) §3 (tokens),
§4 (services), §5 (provider forms), §6 (scopes), §7.2 (visibility).
Rules you may not re-decide: [`docs/CANON.md`](../../../docs/CANON.md) §4, §5, §18.

---

## Step 1 — Choose the token

| Situation | Token | File |
| --- | --- | --- |
| One implementation, no substitution planned | the class or `ServiceRef` itself | `<name>-service.ts` |
| An interface with 2+ implementations, or one you will fake in tests | `token<T>("Name")` symbol | `<name>-port.ts` (interface + token, no impl) |
| A plain scalar from config | inject the `ConfigRef`, never a string token | `src/config.ts` |

Symbols are preferred for interfaces — a class token also names an implementation, which hides
substitution in the graph. Put the interface and the token in their own file so the consumer never
imports the implementation:

```ts
// src/modules/billing/invoice-gateway.ts
import { token } from "@latticejs/core"

export interface InvoiceGateway {
  send(invoiceId: string): Promise<void>
}

export const INVOICE_GATEWAY = token<InvoiceGateway>("InvoiceGateway")
```

`token()` uses `Symbol()`, not `Symbol.for()`. Export it exactly once; two `token<T>("X")` calls are
two different tokens and the second one resolves to nothing.

## Step 2 — Choose the scope

Default to `Scope.Singleton`. Widen the lifetime only for a real reason.

| Scope | Pick it when | Never |
| --- | --- | --- |
| `Singleton` (default) | Stateless logic, pools, clients, repositories | — |
| `Module` | One instance per module definition, e.g. a per-module cache namespace | Expecting one per *import* — there is one per definition |
| `Tenant` | Per-tenant connection, per-tenant feature flags | Without a `dispose` — tenants are LRU-evicted |
| `Request` | Current user, request-scoped transaction, correlation state | For anything a singleton will inject |
| `Transient` | Builders, per-call state machines | For anything expensive to construct |

**Lifetime order — a provider may depend only on equal or wider:**

```text
Singleton  >  Module  >  Tenant  >  Request        (Transient adopts its resolver)
```

## Step 3 — Write it, in one of the two forms

Both forms produce an identical `ProviderNode`. Pick the one the surrounding module already uses.

### Class form (default for stateful services)

```ts
// src/modules/billing/invoice-service.ts
import { Inject, Injectable, Scope } from "@latticejs/core"
import { CLOCK, type Clock } from "../../platform/clock.js"
import { InvoiceRepository } from "./invoice-repository.js"

@Injectable({ scope: Scope.Singleton })
export class InvoiceService {
  @Inject(InvoiceRepository) private readonly invoices!: InvoiceRepository
  @Inject(CLOCK) private readonly clock!: Clock

  async issue(orderId: string) {
    return this.invoices.insert({ orderId, issuedAt: this.clock.now() })
  }
}
```

Constructor injection instead of fields — same graph, works under bare `tsc`:

```ts
@Injectable()
export class InvoiceService {
  static deps = [InvoiceRepository, CLOCK] as const

  constructor(
    private readonly invoices: InvoiceRepository,
    private readonly clock: Clock,
  ) {}
}
```

`deps` is positional: entry *i* becomes constructor argument *i*. Using both
`@Injectable({ deps })` and `static deps` on one class is a bootstrap error.

### Declarative form (default for thin, closure-shaped services)

```ts
// src/modules/billing/invoice-service.ts
import { defineService, Scope } from "@latticejs/core"
import { CLOCK } from "../../platform/clock.js"
import { InvoiceRepository } from "./invoice-repository.js"

export const InvoiceService = defineService({
  name: "InvoiceService",
  scope: Scope.Singleton,
  inject: [InvoiceRepository, CLOCK],
  factory: (invoices, clock) => ({
    issue: (orderId: string) => invoices.insert({ orderId, issuedAt: clock.now() }),
  }),
  dispose: () => {},
})
```

`inject` is type-checked against `factory` — adding a token without adding a parameter is a compile
error. Never annotate the parameter types by hand; they are inferred from the tokens.

Optional dependency: `@Optional() @Inject(METRICS) private readonly metrics?: Metrics`. An
unresolved optional token injects `undefined` and emits a doctor hint; an unresolved required token
is `LATTICE_UNKNOWN_TOKEN` at bootstrap.

## Step 4 — Register it in the owning module

Add it to `providers`. If it is bound to a symbol token, use the explicit provider form:

```ts
// src/modules/billing/billing-module.ts
import { defineModule } from "@latticejs/core"
import { INVOICE_GATEWAY } from "./invoice-gateway.js"
import { HttpInvoiceGateway } from "./http-invoice-gateway.js"
import { InvoiceRepository } from "./invoice-repository.js"
import { InvoiceService } from "./invoice-service.js"

export const BillingModule = defineModule({
  name: "billing",
  providers: [
    InvoiceService,
    InvoiceRepository,
    { provide: INVOICE_GATEWAY, useClass: HttpInvoiceGateway },
  ],
  exports: [InvoiceService],
})
```

Other provider forms: `useValue`, `useFactory` + `inject` (+ `dispose`), `useExisting` (true alias,
same instance, never changes scope), and `when` + `cases` for conditional providers. See
[`docs/packages/core.md`](../../../docs/packages/core.md) §5.

## Step 5 — Decide exports (visibility)

A provider is **private to its module unless its token is in `exports`**. Reaching an unexported
provider is a bootstrap error (`LATTICE_PROVIDER_NOT_EXPORTED`), not a lint warning.

Export it only if **all** of these are true:

- another module actually injects it today (not "might later");
- it is the narrowest thing that satisfies that consumer (export `InvoiceService`, not
  `InvoiceRepository`);
- it is a token or an interface-backed provider, not a concrete implementation class, when a
  boundary matters.

Otherwise leave it out. `di/over-exported-module` warns above 5 exports or on an export nobody
imports.

## Step 6 — Know what you added to the graph

One `ProviderNode` plus one `DependencyEdge` per `inject` entry:

```json
{ "id": "provider:billing/InvoiceService", "name": "InvoiceService", "module": "module:billing",
  "scope": "singleton", "role": "service", "file": "src/modules/billing/invoice-service.ts",
  "injects": ["provider:billing/InvoiceRepository", "provider:platform/Clock"] }
```

Verify with:

```bash
pnpm lattice graph --format=json | jq '.providers[] | select(.id=="provider:billing/InvoiceService")'
pnpm lattice doctor --explain provider:billing/InvoiceService
```

## The scope-widening trap

The single most common failure. A `Singleton` that injects a `Request`- or `Tenant`-scoped provider
captures **one** instance for the life of the process — the first request's user, forever.

```ts
// ❌ LATTICE_SCOPE_VIOLATION at bootstrap
@Injectable()                                   // singleton
export class AuditService {
  @Inject(CurrentUser) private readonly user!: Principal   // request-scoped
}
```

Three legal fixes, in order of preference:

1. Take the value as a parameter — `audit.record(ctx.user, event)`.
2. Read it at call time from the context — inject nothing, use `ctx.user` from the handler's `ctx`.
3. Make the consumer `@Injectable({ scope: Scope.Request })` — only if it genuinely holds
   per-request state.

`useExisting` does not launder scope: aliasing a Request-scoped provider from a Singleton token is
the same error.

Check before you commit:

```bash
pnpm lattice doctor                    # rule di/scope-widening, exit 1 on any error
pnpm lattice doctor --explain provider:audit/AuditService
```

`lattice doctor` catches this at graph validation, without booting a server or a database — run it
in the same loop as `pnpm test`, not after.

## Required tests

Add all three to the owning package's `test/` directory:

1. **Behaviour**, with the collaborator overridden:

```ts
import { expect, it } from "vitest"
import { createTestApp, override } from "@latticejs/core/testing"
import { BillingModule } from "../src/modules/billing/billing-module.js"
import { InvoiceService } from "../src/modules/billing/invoice-service.js"
import { CLOCK } from "../src/platform/clock.js"

it("stamps the invoice with the injected clock", async () => {
  const app = await createTestApp(BillingModule, {
    overrides: [override(CLOCK).useValue({ now: () => new Date("2026-08-22T00:00:00Z") })],
  })
  const invoices = await app.resolve(InvoiceService)
  const invoice = await invoices.issue("order_1")
  expect(invoice.issuedAt.toISOString()).toBe("2026-08-22T00:00:00.000Z")
  await app.close()
})
```

2. **Visibility**, if you did *not* export it: a second module that injects it fails to boot with
   `LATTICE_PROVIDER_NOT_EXPORTED`.
3. **Dual-API parity**, if you are adding a provider *capability* to a framework package (not app
   code): `expectGraphsEqual(decoratorGraph, declarativeGraph)`.

## Checklist

- [ ] Token chosen per step 1; symbol tokens live in their own file with the interface.
- [ ] Scope is `Singleton` unless a stated reason says otherwise; no dependency on a narrower scope.
- [ ] Provider registered in exactly one module's `providers`.
- [ ] `exports` changed only if another module injects it today.
- [ ] File is `kebab-case.ts` with one primary export; internal helpers under `src/internal/`.
- [ ] `pnpm lattice doctor` exits 0 — no new `di/*` findings.
- [ ] Behaviour test with `createTestApp` + `override`; `await app.close()` in every test.
- [ ] Public API change ⇒ changeset **and** the doc update in the same PR.

Related: [`lattice-add-module`](../lattice-add-module/SKILL.md) ·
[`lattice-graph-debug`](../lattice-graph-debug/SKILL.md) ·
[DI guide](../../../docs/guides/dependency-injection.md)
