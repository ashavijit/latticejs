"use client"

import { ArrowRight, Check, Copy, Terminal } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { MetricTile } from "@/components/ui/metric-tile"
import { Reveal } from "@/components/ui/reveal"
import { metrics } from "@/lib/site"

const VERIFY_CMD = "pnpm bench && pnpm verify"

/** Reproducible instrument panel showing repository-defended numbers, budgets, and proof command. */
export function MetricsBand() {
  const [copied, setCopied] = useState(false)

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(VERIFY_CMD)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid divide-line overflow-hidden rounded-2xl border border-line sm:grid-cols-2 sm:divide-x lg:grid-cols-4">
        {metrics.map((metric, index) => (
          <Reveal key={metric.label} delay={index * 60} className="h-full">
            <MetricTile
              label={metric.label}
              value={metric.value}
              unit={metric.unit}
              badge={metric.badge}
              delta={metric.delta}
              budgetLabel={metric.budgetLabel}
              budgetPct={metric.budgetPct}
              source={metric.source}
              trend={metric.trend}
              tone={metric.tone}
              className="h-full border-b sm:border-b-0"
            />
          </Reveal>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-well px-4 py-3 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-3 text-ink-muted">
          <span className="inline-flex items-center gap-1.5 text-signal-emerald">
            <Terminal className="size-3.5" />
            <span>Verify locally:</span>
          </span>
          <button
            type="button"
            onClick={copyCommand}
            className="inline-flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1 text-ink transition-colors hover:border-signal-emerald/50"
          >
            <span>{VERIFY_CMD}</span>
            {copied ? (
              <Check className="size-3 text-signal-emerald" />
            ) : (
              <Copy className="size-3 text-ink-muted" />
            )}
          </button>
          <span className="hidden text-[11px] text-ink-faint md:inline">
            autocannon 50 conn · median 7 cold-start spawns · 40 test files
          </span>
        </div>

        <Link
          href="/benchmarks"
          className="inline-flex items-center gap-1.5 font-medium text-signal-emerald hover:underline"
        >
          <span>Full B1–B9 Budgets &amp; Charts</span>
          <ArrowRight className="size-3.5" />
        </Link>
      </div>
    </div>
  )
}
