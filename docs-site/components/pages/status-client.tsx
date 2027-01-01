"use client"

import Link from "next/link"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCtaBanner, DhStepperAndTimeline } from "@/components/dh/blocks"
import { DhBadge, DhStatusDot } from "@/components/dh/primitives"
import { LatticeStatusBar } from "@/components/kit/charts"

const PACKAGES = [
  {
    name: "latticejs",
    version: "0.1.0",
    role: "Meta-package (core + http + data)",
    href: "/docs/getting-started/introduction",
  },
  {
    name: "latticejs-core",
    version: "0.1.0",
    role: "Modules, 5-scope DI, Graph IR, tenancy, AOT",
    href: "/docs/packages/core",
  },
  {
    name: "latticejs-http",
    version: "0.1.0",
    role: "Radix router, 11-stage pipeline, OpenAPI, WS",
    href: "/docs/packages/http",
  },
  {
    name: "latticejs-data",
    version: "0.1.0",
    role: "dto(), JSON Schema, cache, Tx engine",
    href: "/docs/packages/data",
  },
  {
    name: "latticejs-events",
    version: "0.1.0",
    role: "EventBus, Outbox, Sagas, JobQueue, AsyncAPI",
    href: "/docs/packages/events",
  },
  {
    name: "latticejs-cli",
    version: "0.1.0",
    role: "15 commands + Devtools UI + static build",
    href: "/docs/packages/cli",
  },
  {
    name: "latticejs-devtools",
    version: "0.1.0",
    role: "runDoctor, diffGraphs, Mermaid/DOT/HTML, AST",
    href: "/docs/packages/devtools",
  },
]

const ADAPTERS = [
  { name: "latticejs-adapter-bun", target: "Bun.serve()", href: "/docs/adapters/http-adapters" },
  { name: "latticejs-adapter-express", target: "Express", href: "/docs/adapters/http-adapters" },
  { name: "latticejs-adapter-fastify", target: "Fastify v5", href: "/docs/adapters/http-adapters" },
  {
    name: "latticejs-adapter-postgres",
    target: "PostgreSQL (pg)",
    href: "/docs/adapters/data-adapters",
  },
  {
    name: "latticejs-adapter-redis",
    target: "Redis RESP + Lua",
    href: "/docs/adapters/data-adapters",
  },
  {
    name: "latticejs-adapter-nats",
    target: "NATS + JetStream",
    href: "/docs/adapters/messaging-adapters",
  },
  {
    name: "latticejs-adapter-kafka",
    target: "Kafka / KafkaJS",
    href: "/docs/adapters/messaging-adapters",
  },
  {
    name: "latticejs-adapter-sqs",
    target: "AWS SQS / LocalStack",
    href: "/docs/adapters/messaging-adapters",
  },
]

export function StatusPageClient() {
  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <DhBadge tone="emerald">v0.1.0 Unscoped Suite (ADR-0008)</DhBadge>
              <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
                Package <span className="font-pixel text-signal-emerald">Status</span> &amp; CI
                Telemetry
              </h1>
              <p className="mt-3 text-base leading-relaxed text-ink-muted">
                All 7 canonical packages and 8 adapters build dual{" "}
                <span className="font-pixel text-ink">ESM/CJS</span> cleanly with 427 passing tests
                across 40 test files at <code className="text-ink">latticejs.avijits.in</code>.
              </p>
            </div>
            <DhStatusDot state="live" label="All Core Suites Green" />
          </div>

          <DhBackgroundSurface
            variant="grain-glow"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-signal-emerald/35 px-6 py-4 font-mono text-xs"
          >
            <div className="flex items-center gap-3">
              <span className="size-2.5 rounded-full bg-signal-emerald shadow-[0_0_10px_#ea580c]" />
              <span className="text-ink">
                Release train v0.1.0 · 7 packages + 8 adapters · 427/427 assertions passing
              </span>
            </div>
            <span className="text-signal-emerald">biome + tsc + vitest green</span>
          </DhBackgroundSurface>

          <div className="grid gap-6 lg:grid-cols-2">
            <LatticeStatusBar passed={40} total={40} title="40 Vitest Test Suites Passing" />
            <DhStepperAndTimeline />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-line bg-well p-5">
              <h2 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-signal-emerald">
                Canonical Packages (7)
              </h2>
              <div className="flex flex-col gap-2">
                {PACKAGES.map((pkg) => (
                  <Link
                    key={pkg.name}
                    href={pkg.href}
                    className="flex items-center justify-between gap-3 rounded-xl border border-line bg-raised px-3.5 py-2.5 transition-colors hover:border-signal-emerald"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold text-ink">{pkg.name}</p>
                      <p className="text-[11px] text-ink-muted">{pkg.role}</p>
                    </div>
                    <span className="rounded border border-signal-emerald/35 bg-signal-emerald/10 px-2 py-0.5 font-mono text-[10px] text-signal-emerald">
                      {pkg.version}
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-well p-5">
              <h2 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-signal-emerald">
                Official Adapters (8)
              </h2>
              <div className="flex flex-col gap-2">
                {ADAPTERS.map((adp) => (
                  <Link
                    key={adp.name}
                    href={adp.href}
                    className="flex items-center justify-between gap-3 rounded-xl border border-line bg-raised px-3.5 py-2.5 transition-colors hover:border-signal-emerald"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold text-ink">{adp.name}</p>
                      <p className="text-[11px] text-ink-muted">{adp.target}</p>
                    </div>
                    <DhStatusDot state="live" label="0.1.0" />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
