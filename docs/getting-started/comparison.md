# Framework Comparison

An engineering comparison of **LatticeJS** against **NestJS**, **Fastify**, **Express**, and **Hono** — focusing on architecture, runtime guarantees, tooling, and infrastructure ownership.

---

## Side-by-side matrix

| Capability | LatticeJS (`v0.1.0`) | NestJS | Fastify | Hono |
| --- | --- | --- | --- | --- |
| **Core Architecture** | Application Graph IR + Modules | Reflect-metadata DI containers | Plugin tree + hooks | Web Standard router + middleware |
| **Core Runtime Dependencies** | **0 dependencies** | `reflect-metadata`, RxJS, class-* | Fastify plugin ecosystem | 0 core deps (Web Standard) |
| **Static CI Inspection** | Yes (`analyzeProject` AST + `Application.inspect()`) | Requires booting runtime container | No built-in graph IR | No built-in graph IR |
| **DI Scopes & Safety** | 5 scopes (`Singleton`, `Transient`, `Request`, `Scoped`, `Tenant`) + widening guard | 3 scopes; runtime resolution errors | Manual via plugins | Context middleware only |
| **API Spec Emission** | **OpenAPI 3.1 + AsyncAPI 3.0** built in | Plugin decorators (`@nestjs/swagger`) | `@fastify/swagger` plugin | `@hono/zod-openapi` |
| **Durability Primitives** | Built-in **Outbox, Sagas, JobQueue, RFC 6455 WS** | Separate packages (`@nestjs/bull`, cqrs) | External packages | External packages |
| **Multi-Tenancy** | First-class (`TenancyModule`, 8 resolvers, per-tenant DI) | Manual request scoping | Plugin-based | Middleware-based |
| **AOT Production Boot** | `dist/aot.manifest.json` + `bootAot()` | Bundle / webpack manual setup | Plugin boot | Zero-config edge boot |

---

## When to pick LatticeJS vs alternatives

- **Pick LatticeJS** when your TypeScript backend has real modular complexity — multiple domain modules, multi-tenant overrides, database transactions paired with an outbox or sagas, strict CI architecture checks (`lattice doctor`, `lattice diff`), and you want NestJS-level structure without heavyweight `reflect-metadata` globals or vendor lock-in.
- **Pick Fastify or Hono** when building lightweight single-file lambdas, thin API gateways, or edge proxies that do not need modular DI, graph analysis, durable workflows, or repository abstractions. Note that you can still run LatticeJS *on top of* Fastify, Express, or `Bun.serve()` using `latticejs-adapter-*`!
- **Pick NestJS** when your team depends on third-party NestJS ecosystem modules coupled specifically to RxJS observables and legacy experimental decorators.
