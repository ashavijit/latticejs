"use client"

import { ArrowRight, Check, CheckCircle2, Copy, Layers, ShieldCheck, Terminal } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DhStatusIsland } from "@/components/dh/controls"
import { DhBadge, DhDitherButton, DhRimButton, DhStatusDot } from "@/components/dh/primitives"
import { CodeHighlight } from "@/components/ui/code-highlight"
import { cn } from "@/lib/utils"
import { Magnetic, NumberTicker, SplitFlap, TextShimerFallback } from "./hero-helpers"

const HERO_TABS = [
  {
    id: "app",
    label: "AppModule & Route",
    filename: "src/app.module.ts",
    code: `import { Application, Injectable, Module } from "latticejs-core"
import { dto, string, uuid } from "latticejs-data"
import { Contract, Controller, Get, HttpModule } from "latticejs-http"

const User = dto({ id: uuid(), name: string() }, { name: "User" })

@Injectable()
class UserService {
  find(id: string) { return { id, name: "Ada Lovelace" } }
}

@Controller("/users")
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  @Contract({ response: User })
  find(ctx: ContractContext) {
    return this.users.find(ctx.request.params.id)
  }
}

@Module({
  name: "app",
  imports: [HttpModule.forRoot({ port: 3000 })],
  providers: [UserService],
  controllers: [UserController],
})
export class AppModule {}`,
  },
  {
    id: "events",
    label: "Outbox & Saga",
    filename: "src/orders.workflow.ts",
    code: `import { runTransaction } from "latticejs-data"
import { defineWorkflow, event, Outbox } from "latticejs-events"

export const OrderPlaced = event("order.placed", dto({ orderId: uuid() }))

export const FulfillOrder = defineWorkflow("order-fulfillment")
  .step("reserve-inventory", {
    run: (ctx) => ledger.reserve(ctx.input.orderId),
    compensate: (ctx) => ledger.release(ctx.input.orderId),
  })
  .step("emit-receipt", {
    run: (ctx) => Outbox.publish(OrderPlaced.from(ctx.input)),
  })`,
  },
  {
    id: "aot",
    label: "Static AST & AOT",
    filename: "terminal · lattice build --static",
    code: `$ lattice build --static --outDir dist
✔ analyzeProject() AST scan       14 modules · 0 imports executed
✔ validateGraph()                 0 cycles · 0 scope widening
✔ openApiDocument()               OpenAPI 3.1 emitted (42 routes)
✔ asyncApiDocument()              AsyncAPI 3.0 emitted (6 channels)
✔ aot.manifest.json               checksum sha256:9f4a…c21e

$ LATTICE_AOT_MANIFEST=dist/aot.manifest.json node dist/main.js
→ Booted via bootAot() in 27.6ms · 41.2k req/s ready`,
  },
] as const

const PREFLIGHT_CHECKS = [
  { label: "Application Graph IR", value: "Deterministic · Serializable" },
  { label: "DI Scopes (5 tiers)", value: "0 leaks · 0 cycles" },
  { label: "Decorator Strategy", value: "Stage 3 · 0 reflect-metadata" },
  { label: "Core Dependencies", value: "0 third-party runtime deps" },
  { label: "CLI + Devtools UI", value: "15 commands · :4100 web UI" },
]

/** Oxidized Rust atmospheric hero modeled directly after aether-docs + designs.here hero-grid. */
export function Hero() {
  const [tabId, setTabId] = useState<(typeof HERO_TABS)[number]["id"]>("app")
  const [pkgMgr, setPkgMgr] = useState<"pnpm" | "npm" | "bun">("pnpm")
  const [copied, setCopied] = useState(false)

  const activeTab = HERO_TABS.find((t) => t.id === tabId) ?? HERO_TABS[0]
  const installCmd =
    pkgMgr === "pnpm"
      ? "pnpm add latticejs"
      : pkgMgr === "npm"
        ? "npm install latticejs"
        : "bun add latticejs"

  const copyInstall = () => {
    void navigator.clipboard.writeText(installCmd)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <section className="dh-hero-grid border-b border-line">
      <div className="dh-ruled-inner py-14 sm:py-20">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-8">
          <div className="flex flex-wrap items-center gap-3">
            <DhStatusIsland
              rest="main · v0.1.0"
              busy="Running 40 Vitest suites..."
              done="427 tests passed"
            />
            <DhBadge tone="emerald">v0.1.0 · Dual ESM / CJS</DhBadge>
          </div>
          <SplitFlap value="27.6MS COLD" length={11} />
        </div>

        <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
          {/* Left Hero Column */}
          <div className="flex flex-col gap-6 lg:col-span-6">
            <DhStatusDot state="live" label="Application Graph Runtime · Zero Core Deps" />

            <h1 className="text-4xl font-medium tracking-tight text-ink sm:text-5xl lg:text-[54px] lg:leading-[1.06]">
              Modular TypeScript, <span className="font-pixel text-signal-emerald">compiled</span>{" "}
              into one <span className="font-pixel text-ink">graph</span>.
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-ink-subtle">
              LatticeJS builds a first-class, serializable{" "}
              <span className="font-pixel text-metric-green">Application Graph</span> across
              modules, <span className="font-mono text-ink">5-scope DI</span>, radix routing,
              outbox, sagas, queues, and static AST analysis.
            </p>

            {/* Primary CTA Buttons (designs.here dither-button & rim-button wrapped in Magnetic) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href="/docs/getting-started/quickstart">
                <Magnetic>
                  <DhDitherButton>Start with Quickstart</DhDitherButton>
                </Magnetic>
              </Link>
              <Link href="/components">
                <DhRimButton>Explore UI & Devtools Kit</DhRimButton>
              </Link>
            </div>

            {/* Interactive Package Manager Install Bar */}
            <div className="mt-1 overflow-hidden rounded-xl border border-line-strong bg-raised/90 backdrop-blur-md">
              <div className="flex items-center justify-between border-b border-line px-3 py-2">
                <div className="flex items-center gap-1 font-mono text-[11px]">
                  {(["pnpm", "npm", "bun"] as const).map((mgr) => (
                    <button
                      key={mgr}
                      type="button"
                      onClick={() => setPkgMgr(mgr)}
                      className={cn(
                        "rounded px-2 py-0.5 transition-colors",
                        pkgMgr === mgr
                          ? "bg-signal-emerald font-semibold text-dh-on-accent"
                          : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {mgr}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[10px] text-ink-muted">
                  Node &gt;= 20.11 · TypeScript 5.5+
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 font-mono text-xs">
                <code className="truncate text-ink">
                  <span className="text-signal-emerald">$</span> {installCmd}
                </code>
                <button
                  type="button"
                  onClick={copyInstall}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-line-strong bg-well px-2.5 py-1 text-[11px] text-ink hover:border-signal-emerald"
                >
                  {copied ? (
                    <>
                      <Check className="size-3 text-signal-emerald" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Live Quick Counters */}
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div className="rounded-xl border border-line bg-raised/85 p-3 backdrop-blur-xs">
                <span className="font-mono text-[10px] uppercase text-ink-muted">Cold Start</span>
                <p className="mt-1 font-mono text-lg font-semibold text-signal-emerald">
                  <NumberTicker value={27.6} decimals={1} suffix="ms" />
                </p>
              </div>
              <div className="rounded-xl border border-line bg-raised/85 p-3 backdrop-blur-xs">
                <span className="font-mono text-[10px] uppercase text-ink-muted">Throughput</span>
                <p className="mt-1 font-mono text-lg font-semibold text-ink">
                  <NumberTicker value={41.2} decimals={1} suffix="k/s" />
                </p>
              </div>
              <div className="rounded-xl border border-line bg-raised/85 p-3 backdrop-blur-xs">
                <span className="font-mono text-[10px] uppercase text-ink-muted">Vitest CI</span>
                <p className="mt-1 font-mono text-lg font-semibold text-metric-green">
                  <NumberTicker value={427} suffix=" pass" />
                </p>
              </div>
            </div>
          </div>

          {/* Right Hero Stage: Interactive Code + Preflight Card */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            <div className="overflow-hidden rounded-2xl border border-line-strong bg-code-well text-ink shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-well/80 px-4 py-2.5">
                <div className="flex flex-wrap gap-1">
                  {HERO_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTabId(tab.id)}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors",
                        tab.id === tabId
                          ? "bg-signal-emerald/15 text-signal-emerald"
                          : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[10px] text-ink-muted">{activeTab.filename}</span>
              </div>
              <CodeHighlight code={activeTab.code} className="max-h-[340px]" />
            </div>

            {/* Graph Preflight Diagnostics Strip */}
            <div className="rounded-2xl border border-line bg-raised/85 p-4 backdrop-blur-md">
              <div className="mb-2.5 flex items-center justify-between font-mono text-[11px]">
                <span className="flex items-center gap-1.5 font-semibold text-signal-emerald">
                  <ShieldCheck className="size-3.5" />
                  <span>PREFLIGHT GRAPH GUARANTEES</span>
                </span>
                <Link
                  href="/architecture"
                  className="inline-flex items-center gap-1 text-metric-green hover:underline"
                >
                  <span>Inspect DAG</span>
                  <ArrowRight className="size-3" />
                </Link>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {PREFLIGHT_CHECKS.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-line bg-well/75 px-2.5 py-1.5 font-mono text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 text-ink-subtle">
                      <CheckCircle2 className="size-3 shrink-0 text-signal-emerald" />
                      {item.label}
                    </span>
                    <span className="text-metric-green">{item.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Dock Shortcut Row inside Hero */}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 font-mono text-xs text-ink-muted">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 hover:text-signal-emerald"
            >
              <Layers className="size-3.5" />
              <span>30 Structured Doc Guides</span>
            </Link>
            <Link
              href="/benchmarks"
              className="inline-flex items-center gap-1.5 hover:text-signal-emerald"
            >
              <Terminal className="size-3.5" />
              <span>CI Benchmarks (14% overhead / 27.6ms)</span>
            </Link>
          </div>
          <TextShimerFallback />
        </div>
      </div>
    </section>
  )
}
