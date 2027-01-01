"use client"

import Link from "next/link"
import { useState } from "react"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhBadge, DhDitherButton, DhRimButton } from "@/components/dh/primitives"
import { KitCopyButton, MorphingTabs } from "@/components/kit/motion-primitives"
import { CodeHighlight } from "@/components/ui/code-highlight"

const EXAMPLES = [
  {
    id: "rest-api",
    title: "examples/rest-api",
    badge: "CRUD · OpenAPI 3.1",
    summary:
      "Modular REST API with DTO schemas, response caching, security middleware, and CLI config.",
    run: "pnpm --filter latticejs-example-rest-api start",
    file: "examples/rest-api/src/app.module.ts",
    code: `import { Module } from "latticejs-core"
import { CacheModule, DatabaseModule } from "latticejs-data"
import { HttpModule } from "latticejs-http"
import { UsersModule } from "./users/users.module.js"

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot(),
    CacheModule.forRoot(),
    HttpModule.forRoot({
      port: 3000,
      security: {},
      openapi: {
        path: "/openapi.json",
        info: { title: "LatticeJS REST API", version: "0.1.0" },
      },
    }),
    UsersModule,
  ],
})
export class AppModule {}`,
  },
  {
    id: "saas",
    title: "examples/saas",
    badge: "Multi-Tenancy · Postgres · Redis",
    summary:
      "Tenant header resolution (x-tenant-id), per-tenant pricing strategies, Postgres DB, and Redis cache.",
    run: "pnpm --filter latticejs-example-saas start",
    file: "examples/saas/src/app.module.ts",
    code: `TenancyModule.forRoot({
  resolver: headerResolver("x-tenant-id"),
  registry: [
    createTenant("acme", { tier: "enterprise" }),
    createTenant("globex", { tier: "starter" }),
  ],
  required: true,
}),
DatabaseModule.forRoot(pgUrl ? { adapter: new PostgresDatabase({ connectionString: pgUrl }) } : {}),
CacheModule.forRoot(redisUrl ? { adapter: new RedisCacheAdapter({ url: redisUrl }) } : {})`,
  },
  {
    id: "event-driven",
    title: "examples/event-driven",
    badge: "Outbox · Saga · Queue · WebSocket",
    summary:
      "Domain events, transactional outbox, OrderFulfillmentWorkflow compensations, background queue, and OrdersSocket.",
    run: "pnpm --filter latticejs-example-event-driven start",
    file: "examples/event-driven/src/app.module.ts",
    code: `@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot(),
    EventsModule.forRoot({ events: [OrderPlaced, OrderFulfilled, OrderCompensated] }),
    QueuesModule.forRoot({ pollMs: 15, workers: [{ queue: SendReceiptQueue, concurrency: 2, handle }] }),
    WorkflowsModule.forRoot({ workflows: [OrderFulfillmentWorkflow] }),
    HttpModule.forRoot({ port: 3002, sockets: [OrdersSocket] }),
    OrdersModule,
  ],
})`,
  },
  {
    id: "orm-integrations",
    title: "examples/orm-integrations",
    badge: "Drizzle · Kysely · Prisma",
    summary:
      "Execute typed Drizzle/Kysely queries or Prisma interactive $transaction inside atomic LatticeJS transactions & outbox.",
    run: "pnpm --filter latticejs-example-orm-integrations test",
    file: "examples/orm-integrations/src/drizzle-bridge.ts",
    code: `export async function executeDrizzle<T = unknown>(
  tx: Transaction,
  query: { toSQL(): { sql: string; params: unknown[] } },
): Promise<readonly T[]> {
  const compiled = query.toSQL()
  const statement: Statement = { text: compiled.sql, params: compiled.params }
  const result = await tx.execute<T>(statement)
  return result.rows
}`,
  },
] as const

export function ExamplesPageClient() {
  const [selectedTitle, setSelectedTitle] = useState<string>(EXAMPLES[0].id)
  const current = EXAMPLES.find((ex) => ex.id === selectedTitle) ?? EXAMPLES[0]

  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
          <div className="max-w-3xl">
            <DhBadge tone="emerald">Tested in Vitest · In-Memory & Live Infra</DhBadge>
            <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
              Production <span className="font-pixel text-signal-emerald">blueprints</span> under{" "}
              <span className="font-mono text-ink">examples/</span>.
            </h1>
            <p className="mt-3 text-base leading-relaxed text-ink-muted">
              Every reference application compiles, validates its graph cleanly, and runs in CI with
              optional Postgres/Redis backing stores.
            </p>
          </div>

          <MorphingTabs
            tabs={EXAMPLES.map((e) => e.id)}
            active={selectedTitle}
            onChange={setSelectedTitle}
          />

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-well lg:col-span-5">
              <div>
                <DhBackgroundSurface
                  variant="grain-glow"
                  className="flex h-16 items-center justify-between rounded-none border-x-0 border-t-0 px-6"
                >
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-signal-emerald">
                    {current.badge}
                  </span>
                  <span className="rounded border border-line-strong bg-raised/85 px-2 py-0.5 font-mono text-[10px] text-ink">
                    Runnable Blueprint
                  </span>
                </DhBackgroundSurface>
                <div className="p-6 pb-0">
                  <h2 className="font-mono text-xl font-semibold text-ink">{current.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{current.summary}</p>
                  <div className="mt-5 flex items-center justify-between gap-2 rounded-xl border border-line bg-raised p-3 font-mono text-xs">
                    <code className="truncate text-ink">$ {current.run}</code>
                    <KitCopyButton text={current.run} />
                  </div>
                </div>
              </div>
              <div className="mt-6 flex flex-wrap gap-3 px-6 pb-6">
                <Link href="/docs/getting-started/examples">
                  <DhDitherButton>Read Examples Docs</DhDitherButton>
                </Link>
                <Link href="/docs/getting-started/quickstart">
                  <DhRimButton>Quickstart</DhRimButton>
                </Link>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-line bg-raised lg:col-span-7">
              <div className="flex items-center justify-between border-b border-line bg-well px-4 py-2.5 font-mono text-xs text-ink-muted">
                <span>{current.file}</span>
                <KitCopyButton text={current.code} />
              </div>
              <CodeHighlight code={current.code} showLineNumbers />
            </div>
          </div>
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
