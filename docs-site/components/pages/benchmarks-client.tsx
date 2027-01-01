"use client"

import Link from "next/link"
import { useState } from "react"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhSegmentedControl } from "@/components/dh/controls"
import { DhBadge, DhProgressBar, DhRimButton } from "@/components/dh/primitives"
import { LatticeBarChart, LatticeLineChart } from "@/components/kit/charts"
import { SplitFlap } from "@/components/kit/motion-primitives"

const OVERHEAD_HISTORY = [
  { x: "Round 1", y: 61.6 },
  { x: "Stage 2", y: 48.0 },
  { x: "Stage 3", y: 33.0 },
  { x: "Stage 4", y: 26.5 },
  { x: "Stage 5", y: 21.0 },
  { x: "Stage 6", y: 17.0 },
  { x: "Round 2", y: 14.0 },
]

const BUDGET_ROWS = [
  {
    id: "B1",
    metric: "Cold start (examples/rest-api, 12 modules, 87 providers)",
    target: "< 100 ms",
    actual: "27.6 ms",
    gate: "Hard fail",
  },
  {
    id: "B2",
    metric: "HTTP dispatch overhead vs raw node:http (hello-json)",
    target: "< 15%",
    actual: "~14% ref (~27% 2-vCPU CI)",
    gate: "Hard fail",
  },
  {
    id: "B3",
    metric: "Singleton resolveSync(Token) after bootstrap (p99)",
    target: "< 1 µs",
    actual: "Direct map lookup",
    gate: "Hard fail",
  },
  {
    id: "B4",
    metric: "Graph build (phases 2–4, per 100 providers)",
    target: "< 3 ms",
    actual: "Linear up to 1,000",
    gate: "Hard fail",
  },
  {
    id: "B5",
    metric: "Graph validate phase alone (per 100 providers)",
    target: "< 1 ms",
    actual: "Topological pass",
    gate: "Hard fail",
  },
  {
    id: "B7",
    metric: "Graceful shutdown app.close() on idle app",
    target: "< 50 ms",
    actual: "LIFO teardown + drain",
    gate: "Warn",
  },
]

export function BenchmarksPageClient() {
  const [scenario, setScenario] = useState<"throughput" | "coldstart" | "budgets">("throughput")

  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-2xl">
              <DhBadge tone="emerald">Measured against raw node:http · PERFORMANCE.md</DhBadge>
              <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
                <span className="font-pixel text-signal-emerald">27.6ms</span> cold start.{" "}
                <span className="font-pixel text-ink">14%</span> overhead.
              </h1>
              <p className="mt-3 text-base leading-relaxed text-ink-muted">
                Measured on Node 22 with <code className="text-ink">benchmarks/</code> against raw{" "}
                <code className="text-ink">node:http</code>. Profiler-led passes merged header+body
                writes and made request AbortControllers, trace IDs, and query parsing lazy —
                cutting overhead to ~14% (41.2k req/s) on reference hardware (~27% on shared 2-vCPU
                CI runners).
              </p>
            </div>
            <SplitFlap value="41.2K RPS" length={9} />
          </div>

          <DhBackgroundSurface
            variant="embers"
            className="grid gap-4 rounded-2xl border border-signal-emerald/35 p-6 sm:grid-cols-3"
          >
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                Reference Bootstrap
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">27.6 ms</p>
              <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                12 modules · 87 providers
              </p>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                Merged Fast Path
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">41.2k req/s</p>
              <p className="mt-0.5 font-mono text-[11px] text-ink-muted">~14% vs raw node:http</p>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                Hot DI Lookup
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">&lt; 1 µs</p>
              <p className="mt-0.5 font-mono text-[11px] text-ink-muted">Direct map after boot</p>
            </div>
          </DhBackgroundSurface>

          <div className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-4">
            <DhSegmentedControl
              value={scenario}
              onChange={setScenario}
              options={[
                { id: "throughput", label: "HTTP Throughput & Overhead" },
                { id: "coldstart", label: "Cold Start Allocation" },
                { id: "budgets", label: "B1–B7 CI Matrix" },
              ]}
            />
            <Link href="/docs/reference/performance-and-migration">
              <DhRimButton>Read Budget Specification</DhRimButton>
            </Link>
          </div>

          {scenario === "throughput" ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <LatticeBarChart
                title="Measured Dispatch Throughput (req/s)"
                unit="req/s"
                data={[
                  {
                    label: "LatticeJS Round 2 (Merged Header+Body)",
                    value: 41200,
                    highlight: true,
                    note: "+18%",
                  },
                  { label: "LatticeJS Round 1 Baseline", value: 34800 },
                ]}
              />
              <LatticeLineChart
                title="Dispatch Overhead vs raw node:http (%)"
                unit="%"
                series={OVERHEAD_HISTORY}
              />
            </div>
          ) : null}

          {scenario === "coldstart" ? (
            <div className="grid gap-4 rounded-2xl border border-line bg-well p-6 md:grid-cols-2">
              <DhProgressBar
                label="Measured Cold Start (27.6ms / 100ms B1 Ceiling)"
                value={27.6}
                max={100}
              />
              <DhProgressBar
                label="HTTP Overhead Floor (14% / 15% B2 Target)"
                value={14}
                max={30}
              />
              <DhProgressBar label="Singleton Resolution Budget (< 1µs)" value={95} max={100} />
              <DhProgressBar
                label="Vitest CI Verification (427 passed across 40 files)"
                value={98}
                max={100}
              />
            </div>
          ) : null}

          {scenario === "budgets" ? (
            <div className="overflow-x-auto rounded-2xl border border-line bg-well">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-raised font-mono uppercase tracking-wider text-ink-subtle">
                    <th className="p-4">ID</th>
                    <th className="p-4">Benchmark Scope</th>
                    <th className="p-4">Budget</th>
                    <th className="p-4 text-signal-emerald">Observed / Design</th>
                    <th className="p-4">CI Gate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {BUDGET_ROWS.map((row) => (
                    <tr key={row.id}>
                      <td className="p-4 font-mono font-semibold text-signal-emerald">{row.id}</td>
                      <td className="p-4 text-ink-subtle">{row.metric}</td>
                      <td className="p-4 font-mono text-ink">{row.target}</td>
                      <td className="p-4 font-mono text-signal-emerald">{row.actual}</td>
                      <td className="p-4 font-mono text-ink-muted">{row.gate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
