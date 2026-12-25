"use client"

import Link from "next/link"
import { DhAppHub, DhCodeDiff, DhCtaBanner } from "@/components/dh/blocks"
import { DhBadge, DhDitherButton, DhRimButton } from "@/components/dh/primitives"
import { LatticeFunnelChart, LatticeSankeyChart, LatticeTreemap } from "@/components/kit/charts"

export function ArchitecturePageClient() {
  return (
    <>
      <section className="dh-ruled-band py-14 sm:py-20">
        <div className="dh-ruled-inner flex flex-col gap-10">
          <div className="max-w-3xl">
            <DhBadge tone="emerald">ADR-0001 · ADR-0003 · ADR-0004</DhBadge>
            <h1 className="mt-4 text-4xl font-medium tracking-tight text-ink sm:text-5xl">
              One Application Graph IR. Strict downward edges.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-ink-muted">
              Every module, controller, DTO contract, event listener, workflow saga, job queue, and
              tenant variant lowers into a single deterministic JSON graph before execution.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/docs/concepts/application-graph">
                <DhDitherButton>Read Graph IR Spec</DhDitherButton>
              </Link>
              <Link href="/docs/adr/readme">
                <DhRimButton>Browse All 8 ADRs</DhRimButton>
              </Link>
            </div>
          </div>

          <DhAppHub />

          <div className="grid gap-6 lg:grid-cols-2">
            <LatticeSankeyChart title="Execution & Event Flow Across Layers" />
            <LatticeTreemap title="Six Canonical Packages + 8 Adapters" />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <LatticeFunnelChart title="11-Stage HTTP Request Pipeline" />
            <DhCodeDiff />
          </div>
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
