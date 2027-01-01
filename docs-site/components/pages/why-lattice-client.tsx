"use client"

import {
  ArrowRight,
  CheckCircle2,
  Github,
  Globe,
  Layers,
  Minus,
  ShieldCheck,
  Users,
} from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhBreadcrumbs, DhSegmentedControl } from "@/components/dh/controls"
import {
  DhAvatarGroup,
  DhBadge,
  DhDitherButton,
  DhRimButton,
  DhStatusDot,
} from "@/components/dh/primitives"
import { SplitFlap, TiltCard } from "@/components/kit/motion-primitives"
import { site } from "@/lib/site"

const COMPARISON_TABS = [
  { id: "architecture", label: "Architecture & DI" },
  { id: "contracts", label: "Contracts & Specs" },
  { id: "durability", label: "Durability & Adapters" },
] as const

type CompTab = (typeof COMPARISON_TABS)[number]["id"]

interface CompRow {
  readonly capability: string
  readonly lattice: string
  readonly nest: string
  readonly fastify: string
  readonly hono: string
}

const ROWS: Record<CompTab, readonly CompRow[]> = {
  architecture: [
    {
      capability: "Core Runtime Deps",
      lattice: "0 runtime dependencies",
      nest: "reflect-metadata, RxJS, class-*",
      fastify: "Plugin tree ecosystem",
      hono: "0 core deps",
    },
    {
      capability: "Intermediate Representation",
      lattice: "First-class JSON Application Graph IR",
      nest: "Mutable decorator runtime maps",
      fastify: "Encapsulated plugin context",
      hono: "Route matcher array",
    },
    {
      capability: "DI Scopes & Safety",
      lattice: "5 scopes + bootstrap widening check",
      nest: "3 scopes; runtime resolution",
      fastify: "Manual plugin decoration",
      hono: "Context middleware only",
    },
    {
      capability: "Static CI Inspection",
      lattice: "analyzeProject() AST + lattice doctor",
      nest: "Requires booting runtime app",
      fastify: "None built in",
      hono: "None built in",
    },
  ],
  contracts: [
    {
      capability: "OpenAPI 3.1 Generation",
      lattice: "Built-in from @Contract / dto()",
      nest: "@nestjs/swagger separate package",
      fastify: "@fastify/swagger plugin",
      hono: "@hono/zod-openapi addon",
    },
    {
      capability: "AsyncAPI 3.0 Spec",
      lattice: "Built-in (events, queues, WS)",
      nest: "Third-party community plugins",
      fastify: "Not included",
      hono: "Not included",
    },
    {
      capability: "Schema Lock-in",
      lattice: "Own dto() + Standard Schema v1 bridge",
      nest: "class-validator / zod manual",
      fastify: "JSON Schema / Ajv",
      hono: "Zod / Valibot validators",
    },
    {
      capability: "Authoring Parity",
      lattice: "Decorators == defineX() identical IR",
      nest: "Decorators required",
      fastify: "Functional plugins",
      hono: "Functional handlers",
    },
  ],
  durability: [
    {
      capability: "Outbox & Sagas",
      lattice: "Built-in Outbox + WorkflowEngine",
      nest: "@nestjs/cqrs manual wiring",
      fastify: "Bring your own",
      hono: "Bring your own",
    },
    {
      capability: "Job Queues & WebSockets",
      lattice: "QueuesModule + RFC 6455 sockets",
      nest: "@nestjs/bull + gateway adapters",
      fastify: "@fastify/websocket addon",
      hono: "Runtime-specific WS",
    },
    {
      capability: "Multi-Tenancy",
      lattice: "TenancyModule + 8 resolvers + per-tenant DI",
      nest: "Custom durable context provider",
      fastify: "Manual hook logic",
      hono: "Custom middleware",
    },
    {
      capability: "Swappable Transports",
      lattice: "Node / Bun / Fastify / Express adapters",
      nest: "Express / Fastify adapters",
      fastify: "Fastify server",
      hono: "Fetch API adapters",
    },
  ],
}

export function WhyLatticePageClient() {
  const [compTab, setCompTab] = useState<CompTab>("architecture")

  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-12 py-14 sm:py-16">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-3xl">
              <DhBreadcrumbs items={[{ label: "Home", href: "/" }, { label: "Why LatticeJS" }]} />
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <DhBadge tone="emerald">Architectural Manifesto · ADR-0001 to ADR-0008</DhBadge>
                <DhStatusDot state="live" label="Zero Core Dependencies" />
              </div>
              <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
                Organize what Fastify leaves{" "}
                <span className="font-pixel text-signal-emerald">ad-hoc</span> without decorator
                metadata.
              </h1>
              <p className="mt-4 text-base leading-relaxed text-ink-muted">
                Backend TypeScript teams usually face an awkward binary choice: adopt heavy
                experimental-decorator runtimes tied to{" "}
                <code className="text-ink">reflect-metadata</code>, or stitch twenty micro-libraries
                together by hand without structural safety guarantees. LatticeJS compiles every
                module into one first-class{" "}
                <span className="font-pixel text-signal-emerald">Application Graph</span>.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/docs/getting-started/quickstart">
                  <DhDitherButton>Start in 5 Minutes</DhDitherButton>
                </Link>
                <Link href="/docs/getting-started/comparison">
                  <DhRimButton>Full Comparison Doc</DhRimButton>
                </Link>
              </div>
            </div>
            <SplitFlap value="0 CORE DEPS" length={11} />
          </div>

          {/* 3 Core Architectural Pillars */}
          <div className="grid gap-5 md:grid-cols-3">
            {[
              {
                title: "Graph-First Introspection",
                body: "Application.inspect() and analyzeProject() lower modules, providers, routes, events, workflows, and queues into deterministic JSON without running DB constructors.",
              },
              {
                title: "Infrastructure at the Edges",
                body: "core, http, data, and events never hardcode pg, redis, Fastify, Express, Bun, Kafka, or SQS. Eight official downward adapters swap cleanly at bootstrap.",
              },
              {
                title: "Built-in Reliability",
                body: "Stampede-safe caching, savepoint transactions, transactional Outbox, compensating WorkflowEngine sagas, and RFC 6455 WebSockets share unified graph contracts.",
              },
            ].map((pillar) => (
              <TiltCard key={pillar.title} className="p-5">
                <Layers className="size-5 text-signal-emerald" />
                <h2 className="mt-3 font-mono text-sm font-semibold text-ink">{pillar.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-ink-muted">{pillar.body}</p>
              </TiltCard>
            ))}
          </div>

          {/* Framework Comparison Matrix */}
          <div id="compare" className="flex flex-col gap-5 border-t border-line pt-12">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className="eyebrow">Honest Framework Comparison</span>
                <h2 className="mt-2 text-3xl font-medium tracking-tight text-ink">
                  LatticeJS vs NestJS, Fastify, and Hono
                </h2>
              </div>
              <DhSegmentedControl value={compTab} onChange={setCompTab} options={COMPARISON_TABS} />
            </div>

            <div className="overflow-x-auto rounded-2xl border border-line bg-well">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-raised font-mono uppercase tracking-wider text-ink-subtle">
                    <th className="p-4">Capability</th>
                    <th className="p-4 text-signal-emerald">LatticeJS (v0.1.0)</th>
                    <th className="p-4">NestJS</th>
                    <th className="p-4">Fastify</th>
                    <th className="p-4">Hono</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ROWS[compTab].map((row) => (
                    <tr key={row.capability} className="hover:bg-raised/40">
                      <td className="p-4 font-mono font-medium text-ink">{row.capability}</td>
                      <td className="p-4 font-mono font-semibold text-signal-emerald">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="size-3.5 shrink-0" />
                          {row.lattice}
                        </span>
                      </td>
                      <td className="p-4 text-ink-muted">{row.nest}</td>
                      <td className="p-4 text-ink-muted">{row.fastify}</td>
                      <td className="p-4 text-ink-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <Minus className="size-3 text-ink-faint" />
                          {row.hono}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Team Behind LatticeJS (designs.here team-section pattern) */}
          <div id="team" className="flex flex-col gap-6 border-t border-line pt-12">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className="eyebrow">Team Behind LatticeJS</span>
                <h2 className="mt-2 text-3xl font-medium tracking-tight text-ink">
                  Built in the open with strict architectural standards.
                </h2>
              </div>
              <DhAvatarGroup
                members={[
                  { initials: "AS", name: "Avijit Sen (@ashavijit)", live: true },
                  { initials: "OSS", name: "Open Source Contributors" },
                ]}
              />
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <div className="flex flex-col justify-between rounded-2xl border border-signal-emerald/40 bg-well p-6">
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="flex size-12 items-center justify-center rounded-xl border border-signal-emerald/50 bg-signal-emerald/15 font-mono text-sm font-bold text-signal-emerald">
                        AS
                      </div>
                      <div>
                        <h3 className="font-mono text-base font-semibold text-ink">Avijit Sen</h3>
                        <p className="font-mono text-xs text-signal-emerald">
                          Creator &amp; Lead Maintainer · @ashavijit
                        </p>
                      </div>
                    </div>
                    <DhStatusDot state="live" label="Maintainer" />
                  </div>
                  <p className="mt-4 text-sm leading-relaxed text-ink-muted">
                    Systems &amp; TypeScript runtime architect behind LatticeJS (`latticejs-core`
                    Application Graph IR, 5-scope DI container, AOT manifest pipeline, CLI/Devtools
                    UI, and the oxidized-rust documentation system at{" "}
                    <code className="text-ink">latticejs.avijits.in</code>).
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap gap-3">
                  <a
                    href="https://github.com/ashavijit"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 py-1.5 font-mono text-xs text-ink hover:border-signal-emerald"
                  >
                    <Github className="size-3.5 text-signal-emerald" />
                    <span>GitHub @ashavijit</span>
                  </a>
                  <a
                    href={site.url}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 font-mono text-xs text-ink-subtle hover:border-signal-emerald hover:text-ink"
                  >
                    <Globe className="size-3.5 text-signal-emerald" />
                    <span>latticejs.avijits.in</span>
                  </a>
                </div>
              </div>

              <div className="flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-well">
                <div>
                  <DhBackgroundSurface
                    variant="silk"
                    className="flex h-12 items-center gap-2 rounded-none border-x-0 border-t-0 px-6 font-mono text-xs font-semibold uppercase tracking-wider text-signal-emerald"
                  >
                    <Users className="size-4 text-signal-emerald" />
                    <span>Open Source Contributors</span>
                  </DhBackgroundSurface>
                  <div className="p-6 pb-0">
                    <h3 className="font-mono text-base font-semibold text-ink">
                      Built for transparent review &amp; community adapters
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                      Every change in LatticeJS is gated by Biome boundary rules, strict TypeScript
                      types, Vitest live container CI (Postgres, Redis, NATS), and codified ADRs.
                      Want to contribute an adapter, diagnostic rule, or example app?
                    </p>
                  </div>
                </div>
                <div className="mt-6 flex flex-wrap gap-3 px-6 pb-6">
                  <Link
                    href="/docs/getting-started/introduction"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-signal-emerald px-3.5 py-2 font-mono text-xs font-medium text-dh-on-accent"
                  >
                    <ShieldCheck className="size-3.5" />
                    <span>Read Framework Introduction</span>
                    <ArrowRight className="size-3.5" />
                  </Link>
                  <a
                    href={site.repo}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3.5 py-2 font-mono text-xs text-ink hover:border-signal-emerald"
                  >
                    <span>Open Issues on GitHub</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
