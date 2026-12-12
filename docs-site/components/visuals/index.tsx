import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Feature illustrations.
 *
 * Each one is a small, looping SVG that depicts a thing the framework genuinely does —
 * a graph resolving, a path matching, a saga unwinding — rather than an abstract shape.
 * They share a frame, a stroke language and a motion cadence, and every keyframe they use
 * is declared once in `globals.css`.
 *
 * All of them are pure CSS animation over static markup: no client component, no
 * JavaScript, and they stop moving under `prefers-reduced-motion` with the rest of the
 * site.
 */

/** The inset well every illustration sits in. */
function VizFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "relative h-40 w-full overflow-hidden rounded-[10px] border border-line bg-well",
        className,
      )}
    >
      {children}
    </div>
  )
}

const STROKE = "stroke-[var(--line-strong)]"
const ACCENT = "stroke-[var(--signal-orange)]"
const GOOD = "stroke-[var(--metric-green)]"

/** Providers wiring together: edges trace in, then the resolved node holds. */
export function GraphResolveViz() {
  const nodes = [
    { cx: 40, cy: 40, delay: 0 },
    { cx: 40, cy: 120, delay: 0.2 },
    { cx: 140, cy: 80, delay: 0.5 },
    { cx: 240, cy: 45, delay: 0.9 },
    { cx: 240, cy: 115, delay: 1.1 },
  ]

  return (
    <VizFrame>
      <svg viewBox="0 0 280 160" className="absolute inset-0 h-full w-full" aria-hidden>
        <title>Providers resolving in dependency order</title>

        {["M40 40 L140 80", "M40 120 L140 80", "M140 80 L240 45", "M140 80 L240 115"].map(
          (d, index) => (
            <path
              key={d}
              d={d}
              fill="none"
              strokeWidth="1"
              className={index > 1 ? ACCENT : STROKE}
              style={{
                // biome-ignore lint/style/useNamingConvention: CSS custom property.
                ["--viz-dash" as string]: "130",
                strokeDasharray: 130,
                animation: `viz-trace 4.5s var(--ease-mechanical) ${0.3 + index * 0.25}s infinite`,
              }}
            />
          ),
        )}

        {nodes.map((node) => (
          <circle
            key={`${node.cx}-${node.cy}`}
            cx={node.cx}
            cy={node.cy}
            r="5"
            className="fill-[var(--ink)]"
            style={{
              transformOrigin: `${node.cx}px ${node.cy}px`,
              animation: `viz-node-in 4.5s var(--ease-mechanical) ${node.delay}s infinite`,
            }}
          />
        ))}

        <circle
          cx="140"
          cy="80"
          r="11"
          fill="none"
          strokeWidth="1"
          className={ACCENT}
          style={{ animation: "viz-pulse 4.5s var(--ease-mechanical) 1s infinite" }}
        />
      </svg>
    </VizFrame>
  )
}

/** A request path matched segment by segment against the radix tree. */
export function RouteMatchViz() {
  const segments = ["/users", "/:id", "/invoices"]

  return (
    <VizFrame className="flex items-center justify-center">
      <div className="relative flex flex-col items-center gap-4">
        <div className="flex items-center gap-1 font-mono text-caption uppercase tracking-[-0.24px]">
          {segments.map((segment, index) => (
            <span
              key={segment}
              className={cn(
                "rounded-[3px] border px-2 py-1",
                index === 1
                  ? "border-[var(--signal-orange)] text-[var(--signal-orange)]"
                  : "border-line-strong text-ink-subtle",
              )}
              style={{
                animation: `viz-pulse 3.6s var(--ease-mechanical) ${index * 0.45}s infinite`,
              }}
            >
              {segment}
            </span>
          ))}
        </div>

        <svg viewBox="0 0 200 60" className="h-14 w-52" aria-hidden>
          <title>Segments matching down the tree</title>
          {["M100 4 L40 54", "M100 4 L100 54", "M100 4 L160 54"].map((d, index) => (
            <path
              key={d}
              d={d}
              fill="none"
              strokeWidth="1"
              className={index === 1 ? ACCENT : STROKE}
              style={{
                // biome-ignore lint/style/useNamingConvention: CSS custom property.
                ["--viz-dash" as string]: "80",
                strokeDasharray: 80,
                animation: `viz-trace 3.6s var(--ease-mechanical) ${0.6 + index * 0.15}s infinite`,
              }}
            />
          ))}
        </svg>
      </div>
    </VizFrame>
  )
}

/** A payload sweeping through contract validation, field by field. */
export function ContractGateViz() {
  const fields = [
    { label: "email", tone: "good" as const },
    { label: "name", tone: "good" as const },
    { label: "age", tone: "bad" as const },
  ]

  return (
    <VizFrame className="flex items-center justify-center">
      <div className="relative w-52 overflow-hidden rounded-[3px] border border-line-strong bg-[var(--canvas)]/40 p-3">
        {/* The scanline is the validation pass moving through the payload. */}
        <div
          aria-hidden
          className="absolute inset-y-0 w-8 bg-gradient-to-r from-transparent via-[var(--signal-orange)]/25 to-transparent"
          style={{ animation: "viz-scan 3.2s var(--ease-mechanical) infinite" }}
        />

        <div className="relative flex flex-col gap-2">
          {fields.map((field, index) => (
            <div key={field.label} className="flex items-center gap-2">
              <svg viewBox="0 0 12 12" className="size-3 shrink-0" aria-hidden>
                <title>{field.label}</title>
                {field.tone === "good" ? (
                  <path
                    d="M2 6.5 L5 9.5 L10 3"
                    fill="none"
                    strokeWidth="1.4"
                    className={GOOD}
                    style={{
                      // biome-ignore lint/style/useNamingConvention: CSS custom property.
                      ["--viz-dash" as string]: "16",
                      strokeDasharray: 16,
                      animation: `viz-trace 3.2s var(--ease-mechanical) ${0.4 + index * 0.35}s infinite`,
                    }}
                  />
                ) : (
                  <path
                    d="M3 3 L9 9 M9 3 L3 9"
                    fill="none"
                    strokeWidth="1.4"
                    className={ACCENT}
                    style={{
                      // biome-ignore lint/style/useNamingConvention: CSS custom property.
                      ["--viz-dash" as string]: "18",
                      strokeDasharray: 18,
                      animation: `viz-trace 3.2s var(--ease-mechanical) ${0.4 + index * 0.35}s infinite`,
                    }}
                  />
                )}
              </svg>

              <span className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle">
                {field.label}
              </span>

              <span className="ml-auto h-px flex-1 bg-line" />
            </div>
          ))}
        </div>
      </div>
    </VizFrame>
  )
}

/** Saga steps completing forward, then compensating in reverse. */
export function SagaUnwindViz() {
  const steps = ["reserve", "charge", "notify"]

  return (
    <VizFrame className="flex items-center justify-center">
      <div className="flex w-52 flex-col gap-3">
        {steps.map((step, index) => (
          <div key={step} className="flex flex-col gap-1">
            <div className="flex items-center justify-between font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
              <span>{step}</span>
              <span className={index === 2 ? "text-[var(--signal-orange)]" : "text-ink-faint"}>
                {index === 2 ? "fail" : "undo"}
              </span>
            </div>

            <div className="h-[3px] w-full overflow-hidden rounded-full bg-line">
              <div
                className={cn(
                  "h-full w-full origin-left rounded-full",
                  index === 2 ? "bg-[var(--signal-orange)]" : "bg-[var(--metric-green)]",
                )}
                style={{
                  // Later steps unwind first: compensation runs in reverse order.
                  animation: `${index === 2 ? "viz-fill" : "viz-unwind"} 5s var(--ease-mechanical) ${
                    index === 2 ? 0.2 : (steps.length - index) * 0.4
                  }s infinite`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </VizFrame>
  )
}

/** One emit fanning out to every instance through a bridge. */
export function FanOutViz() {
  const lanes = [
    { d: "M28 80 C 110 80, 150 30, 250 30", tone: GOOD },
    { d: "M28 80 C 110 80, 150 80, 250 80", tone: ACCENT },
    { d: "M28 80 C 110 80, 150 130, 250 130", tone: GOOD },
  ]

  return (
    <VizFrame>
      <svg viewBox="0 0 280 160" className="absolute inset-0 h-full w-full" aria-hidden>
        <title>One event fanning out to every instance</title>

        {lanes.map((lane, index) => (
          <g key={lane.d}>
            <path d={lane.d} fill="none" strokeWidth="1" className={STROKE} />
            <path
              d={lane.d}
              fill="none"
              strokeWidth="1"
              className={lane.tone}
              style={{
                // biome-ignore lint/style/useNamingConvention: CSS custom property.
                ["--viz-dash" as string]: "260",
                strokeDasharray: 260,
                animation: `viz-trace 4s var(--ease-mechanical) ${index * 0.3}s infinite`,
              }}
            />
            <circle
              cx="250"
              cy={index === 0 ? 30 : index === 1 ? 80 : 130}
              r="4"
              className="fill-[var(--ink)]"
            />
          </g>
        ))}

        <circle cx="28" cy="80" r="6" className="fill-[var(--signal-orange)]" />
        <circle
          cx="28"
          cy="80"
          r="12"
          fill="none"
          strokeWidth="1"
          className={ACCENT}
          style={{ animation: "viz-pulse 4s var(--ease-mechanical) infinite" }}
        />
      </svg>
    </VizFrame>
  )
}

/** Requests arriving on separate tenant lanes, isolated end to end. */
export function TenantLanesViz() {
  const lanes = ["acme", "globex", "initech"]

  return (
    <VizFrame className="flex items-center justify-center">
      <div className="flex w-52 flex-col gap-4">
        {lanes.map((lane, index) => (
          <div key={lane} className="flex items-center gap-3">
            <span className="w-14 shrink-0 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
              {lane}
            </span>

            <div className="relative h-px flex-1 bg-line">
              <span
                className={cn(
                  "absolute -top-[3px] size-[7px] rounded-full",
                  index === 1 ? "bg-[var(--signal-orange)]" : "bg-[var(--metric-green)]",
                )}
                style={{
                  animation: `viz-scan 3.4s var(--ease-mechanical) ${index * 0.5}s infinite`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </VizFrame>
  )
}

/** Keyed registry, so a showcase entry names its visual as data. */
export const VISUALS = {
  graph: GraphResolveViz,
  route: RouteMatchViz,
  contract: ContractGateViz,
  saga: SagaUnwindViz,
  fanout: FanOutViz,
  tenant: TenantLanesViz,
} as const

export type VisualKey = keyof typeof VISUALS
