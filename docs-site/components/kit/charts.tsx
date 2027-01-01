"use client"

import { motion } from "motion/react"
import { useState } from "react"
import { cn } from "@/lib/utils"

export interface BarDatum {
  readonly label: string
  readonly value: number
  readonly note?: string
  readonly highlight?: boolean
}

/** Emerald comparison bar chart adapted from starc007/ui-components BarChart. */
export function LatticeBarChart({
  data,
  unit = "",
  title,
}: {
  data: readonly BarDatum[]
  unit?: string
  title: string
}) {
  const max = Math.max(...data.map((d) => d.value), 1)
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <div className="mb-4 flex items-center justify-between">
        <h4 className="font-mono text-xs font-semibold uppercase tracking-wider text-ink">
          {title}
        </h4>
        <span className="font-mono text-[11px] text-ink-muted">{unit}</span>
      </div>
      <div className="flex flex-col gap-3">
        {data.map((item) => {
          const pct = Math.max(4, Math.round((item.value / max) * 100))
          return (
            <div key={item.label} className="flex flex-col gap-1">
              <div className="flex items-center justify-between font-mono text-xs">
                <span
                  className={
                    item.highlight ? "text-signal-emerald font-semibold" : "text-ink-subtle"
                  }
                >
                  {item.label}
                </span>
                <span className="tabular-nums text-ink">
                  {item.value}
                  {unit ? ` ${unit}` : ""}
                  {item.note ? (
                    <span className="ml-2 text-[11px] text-ink-muted">({item.note})</span>
                  ) : null}
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-raised">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.5, ease: "easeOut" }}
                  className={cn(
                    "h-full rounded-full",
                    item.highlight
                      ? "bg-gradient-to-r from-[#c2410c] to-[#fb923c]"
                      : "bg-ink-faint",
                  )}
                />
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Smooth SVG Line Chart with interactive hovered point telemetry. */
export function LatticeLineChart({
  title,
  series,
  unit = "ms",
}: {
  title: string
  series: readonly { readonly x: string; readonly y: number }[]
  unit?: string
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const w = 520
  const h = 160
  const pad = 18
  const minY = Math.min(...series.map((p) => p.y))
  const maxY = Math.max(...series.map((p) => p.y), minY + 1)

  const coords = series.map((pt, i) => {
    const px = pad + (i / Math.max(1, series.length - 1)) * (w - pad * 2)
    const py = h - pad - ((pt.y - minY) / (maxY - minY)) * (h - pad * 2)
    return { ...pt, px, py }
  })

  const path = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.px},${c.py}`).join(" ")
  const area = `${path} L${coords[coords.length - 1]?.px ?? pad},${h - pad} L${coords[0]?.px ?? pad},${h - pad} Z`

  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <div className="mb-3 flex items-center justify-between font-mono text-xs">
        <span className="font-semibold uppercase tracking-wider text-ink">{title}</span>
        <span className="text-signal-emerald">
          {hoverIdx !== null && coords[hoverIdx]
            ? `${coords[hoverIdx]?.x}: ${coords[hoverIdx]?.y} ${unit}`
            : `Latest: ${coords[coords.length - 1]?.y ?? 0} ${unit}`}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-40 w-full overflow-visible">
        <defs>
          <linearGradient id="rustArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#ea580c" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#ea580c" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#rustArea)" />
        <path d={path} fill="none" stroke="#ea580c" strokeWidth="2.2" strokeLinecap="round" />
        {coords.map((pt, i) => (
          <g key={pt.x} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)}>
            <circle
              cx={pt.px}
              cy={pt.py}
              r={hoverIdx === i ? 5 : 3.2}
              fill={hoverIdx === i ? "#fdba74" : "#ea580c"}
              className="cursor-pointer transition-all"
            />
          </g>
        ))}
      </svg>
      <div className="mt-2 flex justify-between font-mono text-[10px] text-ink-muted">
        {series.map((pt) => (
          <span key={pt.x}>{pt.x}</span>
        ))}
      </div>
    </section>
  )
}

/** Donut ring chart showing modular weight/breakdown. */
export function LatticeDonutChart({
  title,
  segments,
}: {
  title: string
  segments: readonly { readonly label: string; readonly value: number; readonly color: string }[]
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0) || 1
  const radius = 50
  const circ = 2 * Math.PI * radius
  let offset = 0

  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="flex flex-col items-center gap-5 sm:flex-row">
        <svg viewBox="0 0 130 130" className="size-32 shrink-0 -rotate-90">
          {segments.map((seg) => {
            const len = (seg.value / total) * circ
            const circle = (
              <circle
                key={seg.label}
                cx="65"
                cy="65"
                r={radius}
                fill="transparent"
                stroke={seg.color}
                strokeWidth="16"
                strokeDasharray={`${len} ${circ - len}`}
                strokeDashoffset={-offset}
              />
            )
            offset += len
            return circle
          })}
        </svg>
        <div className="flex flex-1 flex-col gap-2">
          {segments.map((seg) => (
            <div key={seg.label} className="flex items-center justify-between font-mono text-xs">
              <span className="flex items-center gap-2 text-ink-subtle">
                <span className="size-2.5 rounded-xs" style={{ backgroundColor: seg.color }} />
                {seg.label}
              </span>
              <span className="tabular-nums text-ink">{seg.value}ms</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

/** Interactive Sankey flow chart with SVG Bezier ribbons & node-to-node routing highlights. */
export function LatticeSankeyChart({ title = "Application Graph Flow" }: { title?: string }) {
  const [active, setActive] = useState<string | null>("5-Scope Container")

  const sources = [
    { id: "HTTP / WS", y: 24, targets: ["Application Graph IR", "5-Scope Container"] },
    { id: "Queue / Cron", y: 84, targets: ["5-Scope Container"] },
    { id: "CLI / AST", y: 144, targets: ["Application Graph IR"] },
  ] as const

  const core = [
    { id: "Application Graph IR", sub: "Serializable DAG + Contracts", y: 38 },
    { id: "5-Scope Container", sub: "Boot -> App -> Tenant -> Req -> Tx", y: 130 },
  ] as const

  const sinks = [
    { id: "Postgres Tx", y: 24, from: ["5-Scope Container"] },
    { id: "Redis / NATS", y: 84, from: ["Application Graph IR", "5-Scope Container"] },
    { id: "Outbox & Saga", y: 144, from: ["Application Graph IR", "5-Scope Container"] },
  ] as const

  const leftEdges = [
    { src: "HTTP / WS", sy: 24, dst: "Application Graph IR", dy: 38 },
    { src: "HTTP / WS", sy: 24, dst: "5-Scope Container", dy: 130 },
    { src: "Queue / Cron", sy: 84, dst: "5-Scope Container", dy: 130 },
    { src: "CLI / AST", sy: 144, dst: "Application Graph IR", dy: 38 },
  ]

  const rightEdges = [
    { src: "5-Scope Container", sy: 130, dst: "Postgres Tx", dy: 24 },
    { src: "Application Graph IR", sy: 38, dst: "Redis / NATS", dy: 84 },
    { src: "5-Scope Container", sy: 130, dst: "Redis / NATS", dy: 84 },
    { src: "Application Graph IR", sy: 38, dst: "Outbox & Saga", dy: 144 },
    { src: "5-Scope Container", sy: 130, dst: "Outbox & Saga", dy: 144 },
  ]

  const isHighlighted = (nodeId: string) => {
    if (!active) return false
    if (active === nodeId) return true
    return (
      leftEdges.some(
        (e) => (e.src === active && e.dst === nodeId) || (e.dst === active && e.src === nodeId),
      ) ||
      rightEdges.some(
        (e) => (e.src === active && e.dst === nodeId) || (e.dst === active && e.src === nodeId),
      )
    )
  }

  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="font-mono text-xs font-semibold uppercase tracking-wider text-ink">
            {title}
          </h4>
          <span className="hidden rounded border border-line bg-raised px-2 py-0.5 font-mono text-[10px] text-ink-muted sm:inline">
            Entrypoints → Kernel → Execution Sinks
          </span>
        </div>
        <span className="font-mono text-[11px] text-signal-emerald">
          {active ? `Focused: ${active}` : "Hover or select node to trace flow"}
        </span>
      </div>

      {/* Desktop connected Sankey flow with pixel-aligned 168px Bezier ribbons */}
      <div className="hidden md:grid md:grid-cols-[minmax(150px,1fr)_88px_minmax(220px,1.25fr)_88px_minmax(150px,1fr)] md:items-center">
        {/* Sources (height = 3*48 + 2*12 = 168px) */}
        <div className="flex flex-col gap-3">
          {sources.map((s) => {
            const lit = isHighlighted(s.id)
            return (
              <button
                key={s.id}
                type="button"
                onMouseEnter={() => setActive(s.id)}
                onFocus={() => setActive(s.id)}
                onClick={() => setActive(s.id)}
                className={cn(
                  "flex h-12 items-center justify-between rounded-lg border px-3.5 font-mono text-xs transition-all",
                  active === s.id
                    ? "border-signal-emerald bg-signal-emerald/15 font-semibold text-ink shadow-xs"
                    : lit
                      ? "border-signal-emerald/55 bg-raised text-ink"
                      : "border-line bg-raised text-ink-subtle hover:border-line-strong",
                )}
              >
                <span>{s.id}</span>
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    lit ? "bg-signal-emerald" : "bg-ink-faint/50",
                  )}
                />
              </button>
            )
          })}
        </div>

        {/* Left SVG connectors */}
        <svg
          viewBox="0 0 100 168"
          preserveAspectRatio="none"
          className="h-[168px] w-full"
          aria-hidden
        >
          {leftEdges.map((edge) => {
            const on = active === edge.src || active === edge.dst
            const path = `M 0 ${edge.sy} C 48 ${edge.sy}, 52 ${edge.dy}, 100 ${edge.dy}`
            return (
              <path
                key={`${edge.src}-${edge.dst}`}
                d={path}
                fill="none"
                stroke={on ? "var(--signal-emerald)" : "var(--line-strong)"}
                strokeOpacity={on ? 0.9 : 0.45}
                strokeWidth={on ? 2.2 : 1.3}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>

        {/* Core Kernel (height = 2*76 + 16 = 168px) */}
        <div className="flex flex-col gap-4">
          {core.map((c) => {
            const lit = isHighlighted(c.id)
            return (
              <button
                key={c.id}
                type="button"
                onMouseEnter={() => setActive(c.id)}
                onFocus={() => setActive(c.id)}
                onClick={() => setActive(c.id)}
                className={cn(
                  "flex h-[76px] flex-col items-center justify-center rounded-xl border px-4 text-center font-mono transition-all",
                  active === c.id
                    ? "border-signal-emerald bg-signal-emerald/16 text-signal-emerald shadow-sm"
                    : lit
                      ? "border-signal-emerald/60 bg-signal-emerald/10 text-signal-emerald"
                      : "border-line-strong bg-raised text-ink-subtle hover:border-signal-emerald/50",
                )}
              >
                <span className="text-xs font-semibold">{c.id}</span>
                <span className="mt-1 text-[10px] text-ink-muted">{c.sub}</span>
              </button>
            )
          })}
        </div>

        {/* Right SVG connectors */}
        <svg
          viewBox="0 0 100 168"
          preserveAspectRatio="none"
          className="h-[168px] w-full"
          aria-hidden
        >
          {rightEdges.map((edge) => {
            const on = active === edge.src || active === edge.dst
            const path = `M 0 ${edge.sy} C 48 ${edge.sy}, 52 ${edge.dy}, 100 ${edge.dy}`
            return (
              <path
                key={`${edge.src}-${edge.dst}`}
                d={path}
                fill="none"
                stroke={on ? "var(--signal-emerald)" : "var(--line-strong)"}
                strokeOpacity={on ? 0.9 : 0.45}
                strokeWidth={on ? 2.2 : 1.3}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>

        {/* Sinks (height = 3*48 + 2*12 = 168px) */}
        <div className="flex flex-col gap-3">
          {sinks.map((k) => {
            const lit = isHighlighted(k.id)
            return (
              <button
                key={k.id}
                type="button"
                onMouseEnter={() => setActive(k.id)}
                onFocus={() => setActive(k.id)}
                onClick={() => setActive(k.id)}
                className={cn(
                  "flex h-12 items-center justify-between rounded-lg border px-3.5 font-mono text-xs transition-all",
                  active === k.id
                    ? "border-signal-emerald bg-signal-emerald/15 font-semibold text-ink shadow-xs"
                    : lit
                      ? "border-signal-emerald/55 bg-raised text-ink"
                      : "border-line bg-raised text-ink-subtle hover:border-line-strong",
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    lit ? "bg-signal-emerald" : "bg-ink-faint/50",
                  )}
                />
                <span>{k.id}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Mobile stacked fallback */}
      <div className="flex flex-col gap-3 md:hidden">
        <div className="grid grid-cols-3 gap-2">
          {sources.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActive(s.id)}
              className={cn(
                "rounded-lg border px-2 py-2 font-mono text-[11px]",
                isHighlighted(s.id)
                  ? "border-signal-emerald bg-signal-emerald/12 text-ink"
                  : "border-line bg-raised text-ink-subtle",
              )}
            >
              {s.id}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {core.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActive(c.id)}
              className={cn(
                "rounded-xl border px-3 py-3 text-center font-mono text-xs font-semibold",
                isHighlighted(c.id)
                  ? "border-signal-emerald bg-signal-emerald/15 text-signal-emerald"
                  : "border-line-strong bg-raised text-ink",
              )}
            >
              {c.id}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {sinks.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => setActive(k.id)}
              className={cn(
                "rounded-lg border px-2 py-2 font-mono text-[11px]",
                isHighlighted(k.id)
                  ? "border-signal-emerald bg-signal-emerald/12 text-ink"
                  : "border-line bg-raised text-ink-subtle",
              )}
            >
              {k.id}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

/** Package & Adapter Treemap block visualizer (starc007/ui-components Treemap). */
export function LatticeTreemap({ title = "Workspace Footprint" }: { title?: string }) {
  const cells = [
    { name: "core", span: "col-span-2 row-span-2", note: "0 deps · DI + Graph IR" },
    { name: "http", span: "col-span-2", note: "Radix + Pipeline + WS" },
    { name: "data", span: "col-span-1", note: "dto + Cache + Tx" },
    { name: "events", span: "col-span-1", note: "Outbox + Sagas" },
    { name: "cli", span: "col-span-2", note: "15 commands + Devtools UI" },
    { name: "devtools", span: "col-span-1", note: "AST + Doctor" },
    {
      name: "adapters (8)",
      span: "col-span-1",
      note: "pg · redis · nats · kafka · sqs · bun · express · fastify",
    },
  ]
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="grid grid-cols-4 gap-2">
        {cells.map((cell, i) => (
          <div
            key={cell.name}
            className={cn(
              "flex flex-col justify-between rounded-xl border border-line p-3",
              i === 0 ? "border-signal-emerald/50 bg-signal-emerald/15" : "bg-raised",
              cell.span,
            )}
          >
            <span className="font-mono text-xs font-semibold text-ink">{cell.name}</span>
            <span className="mt-2 font-mono text-[10px] text-ink-muted">{cell.note}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Dot Histogram for request latency distribution. */
export function LatticeDotHistogram({ title = "Latency Quantile Dots (µs)" }: { title?: string }) {
  const buckets = [
    { label: "p25", dots: 3 },
    { label: "p50", dots: 6 },
    { label: "p75", dots: 5 },
    { label: "p90", dots: 3 },
    { label: "p99", dots: 2 },
  ]
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="flex items-end justify-around gap-3 pt-4">
        {buckets.map((b) => (
          <div key={b.label} className="flex flex-col items-center gap-1.5">
            <div className="flex flex-col-reverse gap-1">
              {Array.from({ length: b.dots }, (_, n) => `${b.label}-${n}`).map((dotId) => (
                <span key={dotId} className="size-3 rounded-full bg-signal-emerald" />
              ))}
            </div>
            <span className="mt-1 font-mono text-[11px] text-ink-muted">{b.label}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 11-Stage HTTP Request Pipeline Funnel (starc007/ui-components FunnelChart). */
export function LatticeFunnelChart({ title = "Pipeline Early-Exit Funnel" }: { title?: string }) {
  const stages = [
    { name: "Incoming Connection", pct: 100 },
    { name: "Security Headers + CORS", pct: 97 },
    { name: "Rate Limiter (Token Bucket)", pct: 92 },
    { name: "Tenancy Resolver + Auth", pct: 86 },
    { name: "DTO Schema Validation", pct: 81 },
    { name: "Controller + Response ETag", pct: 80 },
  ]
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="flex flex-col gap-2">
        {stages.map((s) => (
          <div key={s.name} className="flex items-center gap-3 font-mono text-xs">
            <div className="flex flex-1 justify-center rounded bg-raised py-1">
              <div
                className="rounded bg-signal-emerald/25 px-2 py-0.5 text-center text-ink"
                style={{ width: `${s.pct}%` }}
              >
                {s.name}
              </div>
            </div>
            <span className="w-10 text-right tabular-nums text-signal-emerald">{s.pct}%</span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Status Bar (40 CI test suites) & Heat Calendar. */
export function LatticeStatusBar({
  passed = 40,
  total = 40,
  title = "CI Test Suite Bar",
}: {
  passed?: number
  total?: number
  title?: string
}) {
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <div className="mb-3 flex items-center justify-between font-mono text-xs">
        <span className="font-semibold uppercase tracking-wider text-ink">{title}</span>
        <span className="text-signal-emerald">
          {passed}/{total} files passing
        </span>
      </div>
      <div className="grid grid-cols-20 gap-1">
        {Array.from({ length: total }, (_, n) => n + 1).map((suiteNum) => (
          <span
            key={`suite-${suiteNum}`}
            title={`Suite #${suiteNum}: green`}
            className="h-6 rounded-[2px] bg-signal-emerald/85 transition-opacity hover:opacity-75"
          />
        ))}
      </div>
    </section>
  )
}

export function LatticeHeatCalendar({ title = "Verification Cadence" }: { title?: string }) {
  const intensities = [
    { id: "d1", level: 2 },
    { id: "d2", level: 3 },
    { id: "d3", level: 1 },
    { id: "d4", level: 4 },
    { id: "d5", level: 3 },
    { id: "d6", level: 2 },
    { id: "d7", level: 4 },
    { id: "d8", level: 1 },
    { id: "d9", level: 3 },
    { id: "d10", level: 4 },
    { id: "d11", level: 4 },
    { id: "d12", level: 2 },
    { id: "d13", level: 3 },
    { id: "d14", level: 4 },
    { id: "d15", level: 3 },
    { id: "d16", level: 2 },
    { id: "d17", level: 4 },
    { id: "d18", level: 4 },
    { id: "d19", level: 3 },
    { id: "d20", level: 4 },
    { id: "d21", level: 2 },
  ]
  const bg = [
    "bg-raised",
    "bg-signal-emerald/25",
    "bg-signal-emerald/45",
    "bg-signal-emerald/70",
    "bg-signal-emerald",
  ]
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="grid grid-cols-7 gap-1.5">
        {intensities.map((cell) => (
          <span
            key={cell.id}
            className={cn("h-5 rounded-[3px] border border-line/50", bg[cell.level])}
          />
        ))}
      </div>
    </section>
  )
}

/** Bump Rank Chart comparing runtime efficiency positions across phases. */
export function LatticeBumpChart({ title = "Optimization Trajectory" }: { title?: string }) {
  const rows = [
    { label: "Merged Header+Body Write", before: "#4", after: "#1" },
    { label: "Lazy Abort/Trace Allocation", before: "#3", after: "#1" },
    { label: "Compressed Radix Lookup", before: "#2", after: "#1" },
  ]
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-well p-5">
      <h4 className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
        {title}
      </h4>
      <div className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <div
            key={r.label}
            className="flex items-center justify-between rounded-lg border border-line bg-raised px-3 py-2 font-mono text-xs"
          >
            <span className="text-ink-subtle">{r.label}</span>
            <span className="text-signal-emerald">
              {r.before} → {r.after}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
