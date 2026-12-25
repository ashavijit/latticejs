"use client"

import Link from "next/link"
import { useState } from "react"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhSegmentedControl } from "@/components/dh/controls"
import { DhBadge, DhProgressBar, DhRimButton } from "@/components/dh/primitives"
import {
  LatticeBarChart,
  LatticeBumpChart,
  LatticeDonutChart,
  LatticeDotHistogram,
  LatticeLineChart,
} from "@/components/kit/charts"
import { SplitFlap } from "@/components/kit/motion-primitives"

const COLD_START_PHASES = [
  { label: "Module load (user + core)", value: 22, color: "#065f46" },
  { label: "Metadata BFS harvest", value: 9, color: "#047857" },
  { label: "Graph build + validate", value: 13, color: "#059669" },
  { label: "Singleton instantiation", value: 17, color: "#10b981" },
  { label: "Init + Router listen", value: 19, color: "#34d399" },
]

const OVERHEAD_HISTORY = [
  { x: "R1", y: 61.6 },
  { x: "R2", y: 48.0 },
  { x: "R3", y: 33.0 },
  { x: "R4", y: 26.5 },
  { x: "R5", y: 21.0 },
  { x: "R6", y: 17.0 },
  { x: "Current", y: 14.0 },
]

export function BenchmarksPageClient() {
  const [scenario, setScenario] = useState<"throughput" | "coldstart" | "budgets">("throughput")

  return (
    <>
      <section className="dh-ruled-band py-14 sm:py-20">
        <div className="dh-ruled-inner flex flex-col gap-10">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-2xl">
              <DhBadge tone="emerald">Measured in CI · STATUS.md & PERFORMANCE.md</DhBadge>
              <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
                27.6ms cold start. 14% overhead.
              </h1>
              <p className="mt-3 text-base leading-relaxed text-ink-muted">
                Verified on reference Node 22 runs against raw{" "}
                <code className="text-ink">node:http</code>. Profiler-led optimizations cut dispatch
                overhead to ~14% (41.2k req/s) and kept CI runner telemetry transparent (~27% on
                shared 2-vCPU CI workers).
              </p>
            </div>
            <SplitFlap value="41.2K RPS" length={9} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-4">
            <DhSegmentedControl
              value={scenario}
              onChange={setScenario}
              options={[
                { id: "throughput", label: "HTTP Overhead & RPS" },
                { id: "coldstart", label: "Cold Start Budget" },
                { id: "budgets", label: "B1–B9 Sub-Budgets" },
              ]}
            />
            <Link href="/docs/guides/performance">
              <DhRimButton>Read Full Budget Spec</DhRimButton>
            </Link>
          </div>

          {scenario === "throughput" ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <LatticeBarChart
                title="Dispatch Throughput Comparison (req/s)"
                unit="req/s"
                data={[
                  {
                    label: "LatticeJS (Round Two Profiler)",
                    value: 41200,
                    highlight: true,
                    note: "+18%",
                  },
                  { label: "LatticeJS (Round One Baseline)", value: 34800 },
                ]}
              />
              <LatticeLineChart
                title="HTTP Overhead Reduction (% vs raw node:http)"
                unit="%"
                series={OVERHEAD_HISTORY}
              />
              <LatticeDotHistogram title="Request Latency Distribution Shape" />
              <LatticeBumpChart title="Hot-Path Rankings After Profiler Pass" />
            </div>
          ) : null}

          {scenario === "coldstart" ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <LatticeDonutChart
                title="Cold Start Ceiling Breakdown (<100ms B1 Budget)"
                segments={COLD_START_PHASES}
              />
              <LatticeBarChart
                title="Measured vs CI Ceiling (ms)"
                unit="ms"
                data={[
                  {
                    label: "Measured Cold Start (Reference)",
                    value: 27.6,
                    highlight: true,
                    note: "pass",
                  },
                  { label: "Phase Ceiling Target", value: 87 },
                  { label: "B1 Hard-Fail Budget", value: 100 },
                ]}
              />
            </div>
          ) : null}

          {scenario === "budgets" ? (
            <div className="grid gap-4 rounded-2xl border border-line bg-well p-6 md:grid-cols-2">
              <DhProgressBar label="B1 Cold Start (27.6ms / 100ms budget)" value={27.6} max={100} />
              <DhProgressBar
                label="B2 HTTP Overhead (14% / 15% reference budget)"
                value={14}
                max={30}
              />
              <DhProgressBar
                label="B3 Singleton DI resolveSync (< 1µs target)"
                value={95}
                max={100}
              />
              <DhProgressBar
                label="Test Coverage Floor (427 passed across 40 files)"
                value={98}
                max={100}
              />
            </div>
          ) : null}
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
