---
name: lattice-graph-debug
description: Use when a LatticeJS app fails to boot or wires up wrong — "circular dependency", "cannot resolve token", "LATTICE_CIRCULAR_DEPENDENCY", "LATTICE_UNKNOWN_TOKEN", "LATTICE_SCOPE_VIOLATION", "LATTICE_PROVIDER_NOT_EXPORTED", "LATTICE_MODULE_NOT_IMPORTED", "LATTICE_DUPLICATE_PROVIDER", "LATTICE_UNMATCHED_CONDITION", "LATTICE_NO_SERVER_BOUND", "scope widening", "module boundary violation", "missing export", "provider is undefined", "app won't start", "lattice doctor fails", "bootstrap error". Gives a symptom → cause → fix table, the exact diagnostic commands, LATTICE_DEBUG namespaces, and how to read graph.json to confirm the fix.
---

# Debug a LatticeJS bootstrap or wiring failure

Read first: [`docs/packages/core.md`](../../../docs/packages/core.md) §6.2 (scope widening), §7.2
(visibility), §7.3 (cycles), §8.4 (bootstrap phases B0–B7), §12 (graph nodes).
Rule catalogue: [`docs/packages/devtools.md`](../../../docs/packages/devtools.md) §2.3.

Every one of these failures is found at **graph validation (phase B3)** — before a port is bound,
before a database connects. That means you can reproduce and fix all of them without running the
app. Never debug these by adding logs to a constructor.

---

## Step 0 — Reproduce without booting

```bash
pnpm lattice doctor            # all rules, ordered by severity; exit 1 on any error
pnpm lattice graph             # tree render of modules → providers → routes
pnpm lattice modules           # module tree with provider/route counts
```

`lattice doctor` builds and validates a real graph in analysis mode: modules are constructed, the
graph is validated, then the process stops before `onStart`. Safe in CI, safe on a laptop with no
database.

If the failure only reproduces under `pnpm dev`, it is not a wiring failure — it is a lifecycle or
config failure. Check the phase table in `docs/packages/core.md` §8.4 and the config report first.

## Step 1 — Match the symptom

| Symptom / error code | Cause | Fix |
| --- | --- | --- |
| `LATTICE_CIRCULAR_DEPENDENCY` · doctor `di/circular-dependency` | Providers or modules form a ring. The message names the full path and the module boundaries it crosses. | Break the **weakest** edge in the ring: extract the shared behaviour into a third module both import; or invert one edge with an interface token owned by the lower-level module; or replace the synchronous call with an event. There is no `forwardRef()`. |
| `LATTICE_UNKNOWN_TOKEN` · doctor `di/missing-provider` | A token is injected and no module provides it. Usually a second `token<T>("X")` call, or a provider added to the wrong module. | Register it in exactly one module's `providers`; confirm the token is exported **once** from a single file — `token()` uses `Symbol()`, so two calls are two tokens. |
| `LATTICE_SCOPE_VIOLATION` · doctor `di/scope-widening` | A wider-lived provider depends on a narrower one (Singleton → Request/Tenant). | Pass the value as an argument, read it from `ctx` at call time, or narrow the consumer's scope. Never widen with `useExisting` — aliasing does not launder scope. |
| `LATTICE_PROVIDER_NOT_EXPORTED` · doctor `di/visibility-violation` | The owning module is imported, but the token is not in its `exports`. | Add the token to `exports`, **or** inject the exported wrapper that already uses it, **or** move the provider into the consuming module if it was never shared. |
| `LATTICE_MODULE_NOT_IMPORTED` | The token is exported by another module, but the consumer does not import that module. Imports are not transitive. | Add the module to the consumer's `imports`. Re-export deliberately if you were relying on a transitive path. |
| `LATTICE_DUPLICATE_PROVIDER` | The same token registered twice inside one module. | Register once. For an alias use `{ provide: A, useExisting: B }` — same instance, same scope. |
| `LATTICE_UNMATCHED_CONDITION` | A conditional provider's `when` value matched no `cases` key and there is no `default`. | Set the env var to a known case, add the case, or add `default:`. Note every branch is validated even when inactive. |
| `LATTICE_NO_SERVER_BOUND` | `app.listen()` with no HTTP plugin registered. | `pnpm add @latticejs/http`, then `Application.create(AppModule, { plugins: [http()] })`. |
| `LATTICE_CONFIG_INVALID` (exit 78) | Missing/invalid env at phase B1 — before the graph exists. | Fix every line the report lists; it reports **all** problems at once. `lattice doctor --config` prints the full expected environment. |
| Provider resolves to `undefined` at runtime | An `@Optional()` injection whose token nobody provides. | Doctor emits a `hint`, not an error. Either provide it or handle `undefined` explicitly. |
| doctor `di/unused-provider` | Registered, never injected, never exported. | Delete it, or export it if another module should consume it. Dead providers still cost bootstrap time. |
| doctor `di/over-exported-module` | More than 5 exports, or an export nothing imports. | Shrink `exports` to what a current consumer injects. |
| doctor `http/route-conflict` | Two routes normalize to the same method + path, or use different param names at the same position. | Rename the parameter or split the prefix. Registration order never affects matching. |

## Step 2 — Run the targeted command for that class of failure

```bash
# Cycles: dedicated renderer — shows the ring and the boundaries it crosses
pnpm lattice doctor
pnpm lattice graph --format=tree

# One node: why does it exist, who builds it, in what order, how long
pnpm lattice doctor --explain provider:billing/PaymentGateway

# Whole-graph shape, machine-readable
pnpm lattice graph --format=json > /tmp/graph.json

# Routes and their resolved stage order (hoisting made visible)
pnpm lattice routes --verbose

# Architecture drift against main
pnpm lattice graph --diff dist/graph.main.json

# Paste-able picture for a PR
pnpm lattice graph --format=mermaid
```

`--explain` output is the fastest single diagnostic for "why is this being constructed":

```text
$ lattice doctor --explain provider:billing/PaymentGateway

provider:billing/PaymentGateway
  scope        singleton
  declared     src/billing/payment-gateway.ts:9
  provided by  module:billing  (not exported)
  injects      HttpClient, BillingConfig
  injected by  provider:billing/BillingService
  resolution   AppModule → BillingModule → BillingService → PaymentGateway
  constructed  eagerly at bootstrap, 34ms (async factory: connects to Stripe)
```

## Step 3 — Turn on debug namespaces

`LATTICE_DEBUG` takes a comma-separated namespace list. Namespaces are additive; `*` matches a
segment. Output goes to stderr and never to the structured log stream, so it cannot pollute
production log parsing.

| Namespace | Prints |
| --- | --- |
| `lattice:bootstrap` | Phase boundaries B0–B7 with per-phase timings |
| `lattice:config` | Every resolved config field, its source, and redaction decisions |
| `lattice:graph` | Node and edge insertion, then each validator's findings in order |
| `lattice:di` | Every provider normalization and every `resolve()` with its container id |
| `lattice:module` | Module dedupe, import expansion, export/visibility resolution |
| `lattice:lifecycle` | Each hook invocation, its provider, and its duration |
| `lattice:http` | Route insertion into the radix tree, stage compilation, per-request dispatch |
| `lattice:events` | Handler registration, publish/subscribe edges, outbox flush |

```bash
LATTICE_DEBUG=lattice:graph,lattice:di pnpm lattice doctor     # wiring failures
LATTICE_DEBUG=lattice:module pnpm lattice modules              # visibility failures
LATTICE_DEBUG='lattice:*' pnpm dev 2> boot.log                 # everything, once
```

Rule of thumb: start with `lattice:graph`. It prints the validators in their fixed order — cycles →
visibility → scope → unknown tokens → unused — so the **first** error it reports is the root cause;
everything after it is usually downstream noise.

## Step 4 — Confirm the fix in `graph.json`

The graph is the source of truth. Do not declare a wiring bug fixed because the app started —
assert the node and the edge.

```bash
pnpm lattice build                      # writes dist/graph.json, routes.json, providers.json, schemas.json
```

```bash
# Does the provider exist, in the module you think, at the scope you think?
jq '.providers[] | select(.id=="provider:billing/InvoiceService")' dist/graph.json

# Is the token exported by its owner?
jq '.modules[] | select(.id=="module:users") | .exports' dist/graph.json

# Who injects this provider? (the reverse edge)
jq '.dependencies[] | select(.to=="provider:users/UserService")' dist/graph.json

# Any remaining cross-module edge into an internal provider?
jq '[.dependencies[] | select(.crossesModule==true)] | length' dist/graph.json

# Scope of every provider a singleton injects — should never be request/tenant
jq --arg id "provider:audit/AuditService" '
  [.dependencies[] | select(.from==$id) | .to] as $deps
  | .providers[] | select(.id as $p | $deps | index($p)) | {id, scope}' dist/graph.json
```

What each fix looks like in the file:

| Fix applied | Confirm |
| --- | --- |
| Added a token to `exports` | that token id appears in `modules[].exports` |
| Broke a cycle | `lattice doctor` reports `✓ 0 cycles`; the reversed edge's `from`/`to` are swapped in `dependencies` |
| Narrowed a scope | `providers[].scope` reads `"request"` on the consumer, not the dependency |
| Registered a missing provider | a `ProviderNode` with that `token` exists, and the edge that used to dangle now has a `to` that resolves |
| Removed a duplicate | exactly one `ProviderNode` per `(module, token)` pair |

Programmatic confirmation in a regression test — every bug fix ships one:

```ts
import { expect, it } from "vitest"
import { loadGraph } from "@latticejs/devtools"

it("has no cycles and keeps InvoiceRepository internal", async () => {
  const loaded = await loadGraph({ file: "dist/graph.json" })
  expect(loaded.cycles()).toEqual([])
  expect(loaded.module("module:billing")?.exports)
    .not.toContain("provider:billing/InvoiceRepository")
})
```

For a boundary violation, the regression test is the *failure*: assert that a module importing the
internal token fails to boot with the exact code.

```ts
await expect(createTestApp(BadAppModule)).rejects.toMatchObject({
  code: "LATTICE_PROVIDER_NOT_EXPORTED",
})
```

## Anti-patterns — do not "fix" it this way

- Adding `global: true` to silence `LATTICE_MODULE_NOT_IMPORTED`. Globals are for config, logger and
  clock only; doctor warns above three.
- Exporting the whole module to silence `LATTICE_PROVIDER_NOT_EXPORTED`. Export the one token, or
  inject the wrapper.
- Making a provider `Transient` to dodge `LATTICE_SCOPE_VIOLATION`. Transient adopts its resolver's
  scope and is validated at every injection site; the error moves, it does not disappear.
- Resolving from `app.container` inside a singleton method to reach request state. Use `ctx.container`.
- Setting `validate: "warn"` in `ApplicationOptions`. That converts a build-time failure into a
  production incident.

## Checklist

- [ ] Reproduced with `pnpm lattice doctor` — not by booting the app.
- [ ] Root cause identified from the **first** validator error, not the last.
- [ ] Fix chosen from the table above, not from the anti-pattern list.
- [ ] `pnpm lattice doctor` exits 0 and reports `✓ 0 cycles`.
- [ ] `dist/graph.json` inspected with `jq` and shows the expected node/edge/scope.
- [ ] Regression test added asserting the graph property or the exact error code.
- [ ] If the fix changed a module's `exports` or a provider's scope: doc update + changeset.

Related: [`lattice-add-provider`](../lattice-add-provider/SKILL.md) ·
[`lattice-add-module`](../lattice-add-module/SKILL.md) ·
[Application Graph](../../../docs/concepts/application-graph.md) ·
[DevTools spec](../../../docs/packages/devtools.md)
