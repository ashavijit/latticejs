# Project Structure

Organize LatticeJS applications around vertical feature modules rather than technical layers scattered across global registries.

---

## Standard application layout

```text
my-lattice-app/
├── lattice.config.ts           # CLI entry & lazy AppModule loader
├── package.json
├── tsconfig.json               # experimentalDecorators: false (Stage 3)
├── src/
│   ├── main.ts                 # Application.create(AppModule) + listen()
│   ├── app.module.ts           # Root module importing HttpModule, DatabaseModule, features
│   ├── common/
│   │   ├── filters/            # Exception filters
│   │   └── middleware/         # Custom pipeline stages
│   └── modules/
│       ├── users/
│       │   ├── users.module.ts
│       │   ├── users.controller.ts
│       │   ├── users.service.ts
│       │   └── users.dto.ts
│       └── orders/
│           ├── orders.module.ts
│           ├── orders.controller.ts
│           ├── orders.service.ts
│           └── orders.events.ts
└── tests/
    └── app.test.ts             # createTestApp(AppModule) + provider overrides
```

---

## Monorepo workspace structure

Inside LatticeJS itself (`latticejs`):

```text
latticejs/
├── packages/
│   ├── core/          # DI, modules, Application Graph IR, tenancy, lifecycle
│   ├── http/          # Radix router, pipeline, middleware, OpenAPI 3.1, WebSockets
│   ├── data/          # dto(), JSON Schema / Standard Schema, cache, transactions
│   ├── events/        # EventBus, Outbox, compensating Workflows, JobQueue, AsyncAPI 3.0
│   ├── cli/           # `lattice` binary (15 commands + Devtools UI)
│   ├── devtools/      # Doctor, diffGraphs, impact, Mermaid/DOT/HTML renderers, AST analyzer
│   └── latticejs/     # Meta-package re-exporting core, http, data
├── adapters/
│   ├── bun/           # Bun.serve() HTTP adapter
│   ├── express/       # Express HTTP adapter
│   ├── fastify/       # Fastify v5 HTTP adapter
│   ├── postgres/      # pg pool, savepoint transactions, repository
│   ├── redis/         # Zero-dep RESP client, cache, Lua rate-limit, event bridge
│   ├── nats/          # Zero-dep NATS text protocol & JetStream bridge
│   ├── kafka/         # Kafka topic event bridge & outbox relay
│   └── sqs/           # AWS SQS / LocalStack queue bridge
├── examples/
│   ├── rest-api/      # CRUD REST API with contracts & OpenAPI
│   ├── saas/          # Multi-tenant providers with Postgres & Redis
│   ├── event-driven/  # Outbox + compensating saga + job queue + WebSockets
│   └── orm-integrations/ # Drizzle, Kysely, and Prisma transaction bridges
├── docs/              # Markdown corpus (single source of truth)
└── docs-site/         # Static Next.js + MDX documentation application
```
