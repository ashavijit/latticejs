---
title: "Why LatticeJS: An Application Graph Runtime Without Metadata Magic"
description: "Why we built a modular TypeScript backend framework around an explicit Application Graph IR, zero core dependencies, 5 DI scopes, and honest architectural trade-offs."
date: "2026-12-26"
tags: "architecture, why-latticejs, graph-ir, typescript, philosophy"
series: "Architecture"
part: 1
---

# Why LatticeJS: An Application Graph Runtime Without Metadata Magic

Most TypeScript backend frameworks force an uncomfortable choice early in a project's life. Either you start with a tiny router like Express or Hono and gradually reinvent module boundaries, dependency injection, schema docs, queues, transactions, and health probes by hand — or you adopt a batteries-included OOP framework anchored on global `reflect-metadata` mutations that make cold starts heavy, static CI inspection brittle, and runtime scope leaks hard to diagnose.

**LatticeJS** (`v0.1.0`) takes a different architectural root: every application lowers into a single, immutable, JSON-serializable **Application Graph (`ApplicationGraph`)** before a single constructor executes.

## The Core Problem: Scattered Implicit Metadata

Consider what happens in a typical Node backend as domains multiply:

1. **Routes live in controller classes.**
2. **DTO validation schemas live in decorators or ad-hoc middleware.**
3. **OpenAPI components live in a parallel swagger registry.**
4. **Domain events, queue workers, sagas, and WebSockets exist only inside callback closures.**
5. **DI relationships reside inside invisible `WeakMap` entries populated dynamically at runtime.**

Because five independent subsystems read five separate representations, they routinely disagree. Your OpenAPI spec still documents a deleted body field, a `Singleton` cache secretly retains a `Request`-scoped tenant database handle across users, or `lattice routes` cannot inspect endpoints unless live Postgres and Redis connections succeed first.

LatticeJS collapses those five fragmented descriptions into **one Application Graph IR (`ApplicationGraph`)**:

```ts
import { Application, Injectable, Module, Scope } from "latticejs-core"
import { dto, string, uuid } from "latticejs-data"
import { Contract, type ContractContext, Controller, Get, HttpModule, Post } from "latticejs-http"

const CreateAccountDto = dto({ email: string().min(3), org: string().min(2) }, { name: "CreateAccount" })
const AccountDto = dto({ id: uuid(), email: string(), org: string() }, { name: "Account" })

@Injectable({ scope: Scope.Singleton })
export class AccountsService {
  readonly #records = new Map<string, { id: string; email: string; org: string }>()

  create(input: { email: string; org: string }) {
    const account = { id: crypto.randomUUID(), email: input.email, org: input.org }
    this.#records.set(account.id, account)
    return account
  }

  list() {
    return [...this.#records.values()]
  }
}

@Controller("/accounts")
export class AccountsController {
  static deps = [AccountsService]
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list() {
    return this.accounts.list()
  }

  @Post()
  @Contract({ body: CreateAccountDto, response: AccountDto })
  create(ctx: ContractContext<{ body: typeof CreateAccountDto }>) {
    return this.accounts.create(ctx.request.body)
  }
}

@Module({
  name: "accounts",
  providers: [AccountsService],
  controllers: [AccountsController],
})
export class AccountsModule {}

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      openapi: { path: "/openapi.json", info: { title: "Accounts API", version: "0.1.0" } },
    }),
    AccountsModule,
  ],
})
export class AppModule {}

// Inspect static topology without booting HTTP servers or touching DBs:
const { graph } = await Application.inspect(AppModule)
console.log(graph.modules.map((m) => m.id), graph.routes.map((r) => `${r.method} ${r.path}`))
```

From that single `graph` object:
- `Container` builds immutable lookup bindings without touching decorators per request.
- `OpenAPI 3.1` and `AsyncAPI 3.0` documents derive deterministically from route, event, queue, and socket nodes.
- `runDoctor(graph)` flags `uncontracted-route`, `orphan-event`, `unused-export`, and `god-module` drift in CI.
- `diffGraphs(mainGraph, prGraph)` shows the exact architectural delta of a pull request before merge.

## Why Zero External Runtime Dependencies in Core?

`latticejs-core` imports exclusively from Node's standard library (`node:async_hooks`, `node:crypto`, `node:events`, `node:http`). Every package, CLI invocation, test runner, and serverless function loads core first. Keeping core dependency-free delivers three concrete benefits:

1. **Predictable `27.6 ms` framework boot** (`benchmarks/cold-start.mjs`) instead of hundreds of milliseconds parsing transitive dependency trees.
2. **Zero transitive supply-chain CVEs** in the DI, tenancy, lifecycle, or Graph IR layers.
3. **Full Stage 3 TypeScript compatibility** (`experimentalDecorators: false`) plus 1:1 plain-JavaScript / functional ergonomics (`defineModule`, `defineService`, `routes()`).

## Catching Captive Scope Leaks Before Traffic

Multi-tenant SaaS applications frequently suffer subtle scope bugs: a `Singleton` controller or service accidentally injects a `Request`- or `Tenant`-scoped repository, serving tenant A's rows to tenant B under concurrency.

Because LatticeJS validates `isScopeCompatible(consumerScope, dependencyScope)` across `Singleton < Module < Tenant < Request < Transient` during `Application.create()`, scope widening fails immediately during bootstrap with `LATTICE_SCOPE_WIDENING` and names both offending tokens before port binding ever occurs.

## Why Not LatticeJS? (Honest Trade-Offs)

No architecture fits every workload. Avoid LatticeJS when:
- **You are building a single-file 15KB edge proxy for Cloudflare Workers or Deno Deploy:** Hono's minimal Web Fetch router starts faster in sub-millisecond V8 isolates where DI containers, outbox workers, and long-lived database pools do not exist.
- **Your codebase relies strictly on third-party NestJS ecosystem wrappers:** Switching purely to swap decorator syntax adds migration churn unless you specifically want zero-reflection builds, `Scope.Tenant` isolation, or built-in static AST CI inspection.

## Inside the Graph Engine: Walking One Concrete Boot

To make the Graph IR advantage concrete, look at what happens in the 27.6 milliseconds between `Application.create(AppModule)` and `app.listen(3000)`:

1. **`collectModuleDefinitions()` walks the module tree** (`AppModule` -> `AccountsModule` + `HttpModule`) without instantiating classes. Every `@Module` and `defineModule()` resolves into immutable `ModuleNode` metadata recording explicit `imports`, `providers`, `controllers`, and `exports`.
2. **`buildGraph()` normalizes every provider kind** — class providers reading `static deps`, factory providers, values, aliases, conditional providers selecting `env("NODE_ENV")`, and `tenantProvider()` variant trees — assigning deterministic IDs like `provider:accounts/AccountsService`.
3. **`validateGraph()` proves soundness** across five mathematical invariants before allocating memory for pools or sockets: zero cycles (`LATTICE_CIRCULAR_DEPENDENCY`), zero unresolved tokens (`LATTICE_UNRESOLVED_DEPENDENCY`), zero private leakage across module borders (`LATTICE_MODULE_BOUNDARY_VIOLATION`), zero duplicate bindings, and zero scope widening (`LATTICE_SCOPE_WIDENING`).
4. **Plugins finalize the frozen graph:** `HttpModule` compiles static, param, and wildcard paths into a single compressed `RadixTree`, registers `#/components/schemas/*` directly into OpenAPI 3.1, and pre-binds `Singleton` controller references by ID (`container.resolveById`) so hot-path requests bypass DI lookups entirely.
5. **Startup & shutdown stay symmetric:** Lifecycle hooks fire strictly from lowest topological dependencies upward (`onConfigLoaded` -> `onGraphReady` -> `onModuleInit` -> `onApplicationBootstrap` -> `onModuleReady` -> `onApplicationListen` -> `onApplicationReady`), and any mid-boot exception triggers reverse LIFO cleanup automatically so open connections never leak.

When developers ask why LatticeJS feels noticeably calmer under complex enterprise domains than ad-hoc router stacks, it comes down to this single invariant: **wiring errors, doc drift, and tenant scope leaks become deterministic build/bootstrap properties rather than intermittent production incidents.**

## Next Steps

- Compare line-by-line against NestJS: [LatticeJS vs NestJS](/blogs/latticejs-vs-nestjs)
- Inspect real CI throughput numbers: [Benchmarking LatticeJS](/blogs/benchmarks-and-performance-budget)
- Read the complete framework guide: [Getting Started](/docs/getting-started/quickstart)
