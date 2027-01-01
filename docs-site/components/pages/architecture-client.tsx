"use client"

import Link from "next/link"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCodeDiff, DhCtaBanner } from "@/components/dh/blocks"
import { DhBadge, DhDitherButton, DhRimButton } from "@/components/dh/primitives"
import { CodeHighlight } from "@/components/ui/code-highlight"

const LAYERS = [
  {
    pkg: "latticejs-core",
    deps: "None (0 runtime deps)",
    owns: "Modules, 5-scope DI container, Application Graph IR & validator, 13 lifecycle hooks, Tenancy, Logger, bootAot()",
    forbids: "Must never import HTTP, request/response types, or database drivers",
  },
  {
    pkg: "latticejs-http",
    deps: "core, data",
    owns: "Compressed radix router, 11-stage middleware pipeline, contracts, Node adapter, OpenAPI 3.1, RFC 6455 WebSockets",
    forbids: "Never required for queue workers or pure CLI apps",
  },
  {
    pkg: "latticejs-data",
    deps: "core",
    owns: "dto() schema engine, Standard Schema bridge, stampede-safe CacheModule, nested savepoint runTransaction",
    forbids: "Must never bundle pg, redis, or ORM runtime dependencies",
  },
  {
    pkg: "latticejs-events",
    deps: "core, data",
    owns: "EventBus (retry/DLQ), transactional Outbox, compensating WorkflowEngine sagas, JobQueue, AsyncAPI 3.0",
    forbids: "Must never hardcode broker clients; in-process bus matches remote bridges",
  },
  {
    pkg: "latticejs-cli & devtools",
    deps: "core only",
    owns: "15 CLI commands, runDoctor (7 rules), diffGraphs, blast-radius queries, Mermaid/DOT/HTML explorer, AST analyzer",
    forbids: "Must never execute user providers or DB hooks during static inspection",
  },
  {
    pkg: "latticejs-adapter-* (8)",
    deps: "Downward into contracts",
    owns: "bun, express, fastify (HTTP) · postgres, redis (data/cache) · nats+JetStream, kafka, sqs (messaging)",
    forbids: "Core packages never know which adapter is plugged in",
  },
]

const FUNCTIONAL_SNIPPET = `import { defineModule } from "latticejs-core"
import { defineWorkflow, event, Outbox } from "latticejs-events"

export const OrderPlaced = event("order.placed", dto({ orderId: uuid() }))

export const FulfillOrder = defineWorkflow("order-fulfillment")
  .step("reserve", {
    run: (ctx) => ledger.reserve(ctx.input.orderId),
    compensate: (ctx) => ledger.release(ctx.input.orderId),
  })`

export function ArchitecturePageClient() {
  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
          <div className="max-w-3xl">
            <DhBadge tone="emerald">ADR-0001 · ADR-0003 · ADR-0004</DhBadge>
            <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
              Strict Package <span className="font-pixel text-signal-emerald">Boundaries</span>{" "}
              &amp; One Application Graph
            </h1>
            <p className="mt-4 text-base leading-relaxed text-ink-muted">
              Every module, provider, route, DTO contract, event listener, workflow saga, job queue,
              and tenant override lowers into one deterministic{" "}
              <span className="font-pixel text-ink">JSON graph</span>. Dependencies flow strictly
              downward and are enforced in CI by Biome import rules.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/docs/concepts/application-graph">
                <DhDitherButton>Read Graph IR Spec</DhDitherButton>
              </Link>
              <Link href="/docs/reference/architecture-canon">
                <DhRimButton>Read Architecture Canon</DhRimButton>
              </Link>
            </div>
          </div>

          <DhBackgroundSurface
            variant="silk"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-signal-emerald/35 px-6 py-5"
          >
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                Deterministic IR Contract
              </p>
              <p className="mt-1 text-sm text-ink-subtle">
                Every decorator and functional factory resolves to identical JSON nodes before HTTP,
                Postgres, or Redis adapters initialize.
              </p>
            </div>
            <Link
              href="/components"
              className="rounded-lg border border-line-strong bg-raised/85 px-3.5 py-2 font-mono text-xs font-medium text-ink hover:border-signal-emerald"
            >
              Inspect UI Kit →
            </Link>
          </DhBackgroundSurface>

          <div className="overflow-x-auto rounded-2xl border border-line bg-well">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-raised font-mono uppercase tracking-wider text-ink-subtle">
                  <th className="p-4">Package / Layer</th>
                  <th className="p-4">Allowed Deps</th>
                  <th className="p-4">Owns</th>
                  <th className="p-4">Forbidden From</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {LAYERS.map((row) => (
                  <tr key={row.pkg}>
                    <td className="p-4 font-mono font-semibold text-signal-emerald">{row.pkg}</td>
                    <td className="p-4 font-mono text-ink-subtle">{row.deps}</td>
                    <td className="p-4 text-ink-subtle">{row.owns}</td>
                    <td className="p-4 text-ink-muted">{row.forbids}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <DhCodeDiff />
            <div className="overflow-hidden rounded-2xl border border-line bg-raised">
              <div className="border-b border-line bg-well px-4 py-3 font-mono text-xs text-ink-muted">
                Functional defineX() parity (ADR-0004)
              </div>
              <CodeHighlight code={FUNCTIONAL_SNIPPET} showLineNumbers />
            </div>
          </div>
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
