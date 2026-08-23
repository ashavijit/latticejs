---
name: lattice-add-module
description: Use when creating a new LatticeJS feature module or restructuring an existing one — "add a module", "new feature module", "lattice generate module", "defineModule", "@Module", "wire it into AppModule", "module imports/exports", "public vs internal providers", "module visibility", "should this be its own module", "LATTICE_MODULE_NOT_IMPORTED", "LATTICE_PROVIDER_NOT_EXPORTED", "global module". Gives the folder layout, both authoring forms, the imports/providers/controllers/exports decision, the public/internal split, AppModule wiring, and the checklist for not leaking internals.
---

# Add a feature module to LatticeJS

Read first: [`docs/packages/core.md`](../../../docs/packages/core.md) §7 (modules, visibility,
cycles). Locked decisions: [`docs/CANON.md`](../../../docs/CANON.md) §4, §5, §18.

A module is an **architecture boundary**, not a folder. Create one when a set of providers has a
single reason to change and a small surface other code needs. Do not create one per file, per
entity, or per layer.

---

## Step 1 — Scaffold

Prefer the generator; it emits the wiring so nobody hand-types tokens:

```bash
pnpm lattice generate module billing
```

It writes `src/modules/billing/billing-module.ts` plus an empty barrel-free layout and exits 1 on
collision. Write it by hand only when the module is unusual — a `global` infrastructure module, a
module contributed by a plugin, or a module that lives inside a `packages/*` workspace package.

## Step 2 — Folder layout

One directory per module under `src/modules/`. Files are `kebab-case.ts` with one primary export.

```text
src/modules/billing/
├── billing-module.ts          the ONLY file other modules may import
├── billing-service.ts         exported provider — the module's public behaviour
├── invoice-service.ts         internal provider
├── invoice-repository.ts      internal provider
├── invoice-gateway.ts         interface + token<InvoiceGateway>("InvoiceGateway")
├── http-invoice-gateway.ts    implementation bound to the token
├── billing-controller.ts      controller — never exported, never injected
├── invoice-dto.ts             contracts used by the controller
└── internal/
    └── money.ts               helpers with no provider identity
```

Rule: **nothing outside `src/modules/billing/` imports anything except `billing-module.ts` and the
token/DTO files it re-exports.** A deep import into another module's `invoice-repository.ts` is the
leak this skill exists to prevent; the `arch/layer-violation` doctor rule reports it.

## Step 3 — Write the module, in one of the two forms

Both produce an identical `ModuleNode` and identical `graph.json`.

### Declarative — `defineModule()`

```ts
// src/modules/billing/billing-module.ts
import { defineModule } from "@latticejs/core"
import { BillingController } from "./billing-controller.js"
import { BillingService } from "./billing-service.js"
import { HttpInvoiceGateway } from "./http-invoice-gateway.js"
import { INVOICE_GATEWAY } from "./invoice-gateway.js"
import { InvoiceRepository } from "./invoice-repository.js"
import { InvoiceService } from "./invoice-service.js"
import { DatabaseModule } from "../database/database-module.js"
import { UsersModule } from "../users/users-module.js"

export const BillingModule = defineModule({
  name: "billing",
  imports: [DatabaseModule, UsersModule],
  providers: [
    BillingService,
    InvoiceService,
    InvoiceRepository,
    { provide: INVOICE_GATEWAY, useClass: HttpInvoiceGateway },
  ],
  controllers: [BillingController],
  exports: [BillingService],
})
```

### Class-based — `@Module`

```ts
import { Module } from "@latticejs/core"

@Module({
  name: "billing",
  imports: [DatabaseModule, UsersModule],
  providers: [BillingService, InvoiceService, InvoiceRepository,
              { provide: INVOICE_GATEWAY, useClass: HttpInvoiceGateway }],
  controllers: [BillingController],
  exports: [BillingService],
})
export class BillingModule {}
```

**Always pass `name` explicitly.** `@Module` derives it from the class name minus a trailing
`Module` with no pluralisation guessing (`class UserModule {}` → `"user"`, not `"users"`), and the
name is the graph id `module:billing` that appears in every error message, dashboard and doc.

## Step 4 — Fill the four arrays correctly

| Key | Contains | Rule |
| --- | --- | --- |
| `imports` | other `ModuleRef`s | Only modules whose exports you actually inject. Imports are **not transitive** — importing `A` which imports `B` does not give you `B`'s exports. |
| `providers` | everything the module owns | Every token this module resolves internally, including implementations bound to symbol tokens. |
| `controllers` | HTTP controllers | Never also list them in `providers`; never list them in `exports`. |
| `exports` | tokens, not files | The module's public API. May re-export a token from an import — that is the deliberate re-export. |

`global: true` makes the module's exports visible application-wide. Reserved for config, logger and
clock. `lattice doctor` warns above three global modules. Do not reach for it to silence
`LATTICE_MODULE_NOT_IMPORTED`.

There is no `forwardRef()`. A module cycle is a design defect — extract a third module, invert one
edge with a token owned by the lower-level module, or replace the synchronous call with an event.

## Step 5 — Draw the public/internal split before you write `exports`

```text
module "billing"
 ├── public   (exports)
 │    └── BillingService                  ← what other modules are allowed to depend on
 └── internal
      ├── InvoiceService
      ├── InvoiceRepository
      ├── INVOICE_GATEWAY + HttpInvoiceGateway
      └── BillingController               ← controllers are never exported
```

Export the **narrowest** thing that satisfies a consumer that exists today. Exporting
`InvoiceRepository` because "billing reports might need it" is how a boundary dies. If another
module needs a repository, it needs a service.

Exporting a concrete implementation class instead of an interface token is legal and flagged:
`⚠ billing exports 3 concrete classes; prefer interface tokens`.

## Step 6 — Wire it into AppModule

```ts
// src/app-module.ts
import { defineModule } from "@latticejs/core"
import { AppConfig } from "./config.js"
import { BillingModule } from "./modules/billing/billing-module.js"
import { UsersModule } from "./modules/users/users-module.js"

export const AppModule = defineModule({
  name: "app",
  config: [AppConfig],
  imports: [UsersModule, BillingModule],
})
```

`AppModule` composes; it declares no providers and no controllers of its own. If you are adding one
to `AppModule`, it belongs in a module.

## Step 7 — Verify

```bash
pnpm lattice modules          # module tree with provider and route counts
pnpm lattice graph            # tree render; confirms imports and exported markers
pnpm lattice doctor           # exits 1 on any di/* or arch/* error
```

Expected `lattice modules` shape after the step above:

```text
AppModule
 ├── UsersModule       3 providers · 4 routes
 └── BillingModule     4 providers · 2 routes   → DatabaseModule, UsersModule
```

## Failure modes and their exact fixes

| Bootstrap error | Cause | Fix |
| --- | --- | --- |
| `LATTICE_MODULE_NOT_IMPORTED` | You inject a token another module exports, but did not import that module | Add it to `imports` |
| `LATTICE_PROVIDER_NOT_EXPORTED` | The module is imported, the token is not in its `exports` | Add the token to `exports`, or inject the exported wrapper instead |
| `LATTICE_CIRCULAR_DEPENDENCY` | Two modules import each other, directly or through a chain | Extract a third module, invert with a token, or use an event |
| `LATTICE_DUPLICATE_PROVIDER` | The same token registered twice in one module | Register once; use `useExisting` for an alias |

Full diagnosis loop: [`lattice-graph-debug`](../lattice-graph-debug/SKILL.md).

## Tests to ship with the module

```ts
import { expect, it } from "vitest"
import { createTestApp } from "@latticejs/core/testing"
import { AppModule } from "../src/app-module.js"

it("keeps InvoiceRepository internal to billing", async () => {
  const app = await createTestApp(AppModule)
  const billing = app.graph.modules.find((m) => m.id === "module:billing")
  expect(billing?.exports).toEqual(["provider:billing/BillingService"])
  await app.close()
})
```

Plus one boot test (`createTestApp(AppModule)` resolves and closes cleanly) and, for framework
packages only, a `expectGraphsEqual()` parity test between the `defineModule` and `@Module` forms.

## Checklist — do not leak internals

- [ ] `name` passed explicitly; it matches the folder name.
- [ ] `exports` lists only tokens a *current* consumer injects — ideally one.
- [ ] No controller appears in `exports` or in `providers`.
- [ ] No file outside the module imports anything but `<name>-module.ts`, its token files and its DTOs.
- [ ] `imports` contains no module whose exports you do not inject (`di/unused-provider` and
      `arch/module-coupling` will find the rest).
- [ ] `global: true` not used except for config/logger/clock.
- [ ] Implementations bound to interface tokens; the interface file has no implementation import.
- [ ] `pnpm lattice doctor` exits 0; `pnpm lattice modules` shows the intended shape.
- [ ] Registered in `AppModule.imports`; boot test green.
- [ ] Changeset + doc update if the module ships from a `packages/*` workspace package.

Related: [`lattice-add-provider`](../lattice-add-provider/SKILL.md) ·
[`lattice-add-route`](../lattice-add-route/SKILL.md) ·
[Modules and DI guide](../../../docs/guides/modules-and-di.md)
