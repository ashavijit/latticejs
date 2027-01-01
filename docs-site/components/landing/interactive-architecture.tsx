"use client"

import { ArrowRight, Boxes, Database, Plug, Radio, Route, Terminal } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DhSegmentedControl } from "@/components/dh/controls"
import { DhBadge } from "@/components/dh/primitives"
import { LatticeSankeyChart } from "@/components/kit/charts"
import { cn } from "@/lib/utils"

interface ModuleSpec {
  readonly id: string
  readonly pkg: string
  readonly category: "core" | "adapters" | "tooling"
  readonly summary: string
  readonly href: string
  readonly deps: string
}

const MODULES: readonly ModuleSpec[] = [
  {
    id: "core",
    pkg: "latticejs-core",
    category: "core",
    summary: "Modules, 5-scope DI, Graph IR, validator, 13 lifecycle hooks, tenancy, plugins.",
    href: "/docs/packages/core",
    deps: "0 runtime deps",
  },
  {
    id: "http",
    pkg: "latticejs-http",
    category: "core",
    summary: "Compressed radix router, 11-stage pipeline, OpenAPI 3.1, RFC 6455 WebSockets.",
    href: "/docs/packages/http",
    deps: "core, data",
  },
  {
    id: "data",
    pkg: "latticejs-data",
    category: "core",
    summary:
      "dto() schemas, JSON Schema 2020-12, Standard Schema bridge, cache tags/SWR, Tx engine.",
    href: "/docs/packages/data",
    deps: "core",
  },
  {
    id: "events",
    pkg: "latticejs-events",
    category: "core",
    summary:
      "EventBus, retry/DLQ, transactional Outbox, compensating workflows, JobQueue, AsyncAPI 3.0.",
    href: "/docs/packages/events",
    deps: "core, data",
  },
  {
    id: "cli",
    pkg: "latticejs-cli",
    category: "tooling",
    summary:
      "15 commands: new, g, dev --ui, build --static, graph, openapi, asyncapi, doctor, diff, impact.",
    href: "/docs/packages/cli",
    deps: "core (0 ext deps)",
  },
  {
    id: "devtools",
    pkg: "latticejs-devtools",
    category: "tooling",
    summary:
      "runDoctor (7 rules), diffGraphs, impact queries, Mermaid/DOT/HTML renderers, AST analyzer.",
    href: "/docs/packages/devtools",
    deps: "core only",
  },
  {
    id: "http-adapters",
    pkg: "adapter-{bun,express,fastify}",
    category: "adapters",
    summary: "Swap HTTP servers while preserving identical radix routing, contracts, and tenancy.",
    href: "/docs/adapters/http-adapters",
    deps: "depends downward",
  },
  {
    id: "data-msg-adapters",
    pkg: "adapter-{postgres,redis,nats,kafka,sqs}",
    category: "adapters",
    summary:
      "Savepoints, zero-dep RESP/NATS, JetStream persistence, KafkaJS bridge, AWS/LocalStack SQS.",
    href: "/docs/adapters/data-adapters",
    deps: "depends downward",
  },
]

const PIPELINE = [
  { n: "01", label: "RequestId + Logger", note: "AsyncLocalStorage context capture" },
  { n: "02", label: "Security + CORS", note: "Configurable transport headers" },
  { n: "03", label: "Rate Limiter", note: "Memory or Redis Lua bucket" },
  { n: "04", label: "Tenant + Auth", note: "8 tenancy resolvers + guards" },
  { n: "05", label: "DTO Binding", note: "Standard Schema & coercive DTOs" },
  { n: "06", label: "Handler + ETag", note: "Stream drain & error filter" },
]

export function InteractiveArchitecture() {
  const [filter, setFilter] = useState<"all" | "core" | "adapters" | "tooling">("all")
  const [activeId, setActiveId] = useState("core")

  const visible = MODULES.filter((m) => filter === "all" || m.category === filter)
  const selected = MODULES.find((m) => m.id === activeId) ?? MODULES[0]

  const iconForCategory = (cat: ModuleSpec["category"]) =>
    cat === "core" ? Boxes : cat === "adapters" ? Plug : Terminal

  return (
    <section className="dh-ruled-band">
      <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <DhBadge tone="emerald">Package Boundary</DhBadge>
            <h2 className="mt-3 text-3xl font-medium tracking-tight text-ink sm:text-4xl">
              Strict downward <span className="font-pixel text-signal-emerald">dependencies</span>.
              Swap any adapter cleanly.
            </h2>
          </div>
          <DhSegmentedControl
            value={filter}
            onChange={setFilter}
            options={[
              { id: "all", label: "All Surfaces" },
              { id: "core", label: "Core (4)" },
              { id: "tooling", label: "Tooling (2)" },
              { id: "adapters", label: "Adapters (8)" },
            ]}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-12 lg:items-stretch">
          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-7">
            {visible.map((mod) => {
              const Icon = iconForCategory(mod.category)
              const active = mod.id === selected?.id
              return (
                <div
                  key={mod.id}
                  onClick={() => setActiveId(mod.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      setActiveId(mod.id)
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  className={cn(
                    "flex cursor-pointer flex-col justify-between rounded-xl border p-4 text-left transition-all",
                    active
                      ? "border-signal-emerald bg-signal-emerald/10 shadow-[0_8px_24px_-12px_rgb(234_88_12_/_0.42)]"
                      : "border-line bg-well hover:border-line-strong",
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <Icon className="size-4 text-signal-emerald" />
                      <span className="font-mono text-[10px] text-ink-muted">{mod.deps}</span>
                    </div>
                    <h3 className="mt-2.5 font-mono text-xs font-semibold text-ink">{mod.pkg}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">{mod.summary}</p>
                  </div>
                  <Link
                    href={mod.href}
                    onClick={(e) => e.stopPropagation()}
                    className="mt-3 inline-flex w-fit items-center gap-1 font-mono text-[11px] text-signal-emerald hover:underline"
                  >
                    <span>Read spec</span>
                    <ArrowRight className="size-3" />
                  </Link>
                </div>
              )
            })}
          </div>

          <div className="flex h-full flex-col justify-between gap-4 lg:col-span-5">
            {selected ? (
              <div className="rounded-2xl border border-signal-emerald/35 bg-well p-4">
                <div className="flex items-center justify-between gap-2 font-mono text-xs">
                  <span className="font-semibold text-signal-emerald">{selected.pkg}</span>
                  <span className="rounded-full border border-signal-emerald/30 bg-signal-emerald/10 px-2.5 py-0.5 text-[10px] text-signal-emerald">
                    {selected.deps}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-ink-subtle">{selected.summary}</p>
                <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 font-mono text-[11px]">
                  <span className="text-ink-muted">Enforced by lattice doctor · DAG edge</span>
                  <Link
                    href={selected.href}
                    className="inline-flex items-center gap-1 text-signal-emerald hover:underline"
                  >
                    <span>Open guide</span>
                    <ArrowRight className="size-3" />
                  </Link>
                </div>
              </div>
            ) : null}

            <div className="flex-1 rounded-2xl border border-line bg-well p-5">
              <div className="mb-3 flex items-center justify-between font-mono text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-signal-emerald">
                  <Route className="size-3.5" />
                  HTTP Pipeline Fast Path
                </span>
                <span className="text-[11px] text-ink-muted">11 stages · zero reflect</span>
              </div>
              <div className="flex flex-col gap-2.5">
                {PIPELINE.map((stage) => (
                  <div
                    key={stage.n}
                    className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised px-3 py-2 font-mono text-xs"
                  >
                    <span className="text-ink">
                      <span className="mr-2 text-signal-emerald">{stage.n}</span>
                      {stage.label}
                    </span>
                    <span className="truncate text-[10px] text-ink-muted">{stage.note}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-line bg-well px-4 py-3 font-mono text-xs">
              <span className="flex items-center gap-2 text-ink-subtle">
                <Database className="size-3.5 text-signal-emerald" />
                <Radio className="size-3.5 text-signal-emerald" />
                Full DAG &amp; scope compatibility matrix
              </span>
              <Link href="/architecture" className="text-signal-emerald hover:underline">
                /architecture →
              </Link>
            </div>
          </div>
        </div>

        <LatticeSankeyChart />
      </div>
    </section>
  )
}
