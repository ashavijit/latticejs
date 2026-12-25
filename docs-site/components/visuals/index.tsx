import type { CSSProperties, ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Architectural SVG visualizations for core LatticeJS runtime mechanisms.
 *
 * Uses live emerald tokens (`--signal-emerald`, `--metric-green`) plus SMIL
 * `<animateMotion>` signal orbs and CSS dash-tracing keyframes declared in `globals.css`.
 */

function cssVars(vars: Record<string, string | number>): CSSProperties {
  return vars as CSSProperties
}

function VizFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "relative h-44 w-full overflow-hidden rounded-xl border border-line bg-well",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage: "radial-gradient(rgb(16 185 129 / 0.22) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      />
      {children}
    </div>
  )
}

/** Topological DI graph resolution with traveling resolution packets. */
export function GraphResolveViz() {
  const edges = [
    { id: "e1", d: "M 48 44 C 84 44, 98 84, 140 84", delay: "0s" },
    { id: "e2", d: "M 48 124 C 84 124, 98 84, 140 84", delay: "0.4s" },
    { id: "e3", d: "M 140 84 C 182 84, 198 44, 232 44", delay: "0.9s" },
    { id: "e4", d: "M 140 84 C 182 84, 198 124, 232 124", delay: "1.2s" },
  ]

  const nodes = [
    { cx: 48, cy: 44, label: "PgPool" },
    { cx: 48, cy: 124, label: "Redis" },
    { cx: 232, cy: 44, label: "UserCtrl" },
    { cx: 232, cy: 124, label: "AuthCtrl" },
  ]

  return (
    <VizFrame>
      <svg viewBox="0 0 280 168" className="relative z-10 h-full w-full" aria-hidden>
        <title>Providers resolving in topological dependency order</title>
        <defs>
          <filter id="vizGlowEmerald" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {edges.map((edge, idx) => (
          <g key={edge.id}>
            <path d={edge.d} fill="none" stroke="var(--line-strong)" strokeWidth="1.25" />
            <path
              d={edge.d}
              fill="none"
              stroke="var(--signal-emerald)"
              strokeWidth="1.75"
              strokeLinecap="round"
              style={cssVars({
                "--viz-dash": "140",
                strokeDasharray: 140,
                animation: `viz-trace 3.8s var(--ease-mechanical) ${idx * 0.28}s infinite`,
              })}
            />
            <circle r="3" fill="var(--metric-green)" filter="url(#vizGlowEmerald)">
              <animateMotion dur="2.6s" begin={edge.delay} repeatCount="indefinite" path={edge.d} />
            </circle>
          </g>
        ))}

        {/* Central Graph IR Hub */}
        <circle
          cx="140"
          cy="84"
          r="20"
          fill="rgb(16 185 129 / 0.1)"
          stroke="var(--signal-emerald)"
          strokeOpacity="0.45"
          strokeWidth="1"
          style={{ animation: "viz-pulse 2.8s ease-in-out infinite" }}
        />
        <circle
          cx="140"
          cy="84"
          r="11"
          fill="var(--canvas)"
          stroke="var(--signal-emerald)"
          strokeWidth="1.8"
        />
        <text
          x="140"
          y="87"
          textAnchor="middle"
          className="fill-[var(--signal-emerald)] font-mono text-[8px] font-semibold"
        >
          IR
        </text>

        {nodes.map((node) => (
          <g key={node.label}>
            <circle
              cx={node.cx}
              cy={node.cy}
              r="7"
              fill="var(--canvas)"
              stroke="var(--line-strong)"
              strokeWidth="1.5"
            />
            <circle cx={node.cx} cy={node.cy} r="3" fill="var(--metric-green)" />
            <text
              x={node.cx}
              y={node.cy < 80 ? node.cy - 13 : node.cy + 19}
              textAnchor="middle"
              className="fill-[var(--ink-muted)] font-mono text-[8.5px]"
            >
              {node.label}
            </text>
          </g>
        ))}
      </svg>
    </VizFrame>
  )
}

/** Compressed radix router matching segments down the active route branch. */
export function RouteMatchViz() {
  const activeBranch = "M 140 24 C 140 48, 140 56, 140 82 L 196 128"

  return (
    <VizFrame>
      <svg viewBox="0 0 280 168" className="relative z-10 h-full w-full" aria-hidden>
        <title>Segments matching down the compressed radix tree</title>

        {/* Inactive sibling radix branches */}
        <path
          d="M 140 24 C 102 44, 72 56, 56 86"
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth="1.2"
          strokeDasharray="3 3"
        />
        <path
          d="M 140 82 L 86 128"
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth="1.2"
          strokeDasharray="3 3"
        />

        {/* Matched active path */}
        <path d={activeBranch} fill="none" stroke="var(--signal-emerald)" strokeWidth="2" />
        <circle r="3.5" fill="var(--metric-green)">
          <animateMotion dur="2.2s" repeatCount="indefinite" path={activeBranch} />
        </circle>

        {/* Root segment pill */}
        <rect
          x="104"
          y="10"
          width="72"
          height="20"
          rx="5"
          fill="var(--canvas)"
          stroke="var(--signal-emerald)"
          strokeWidth="1.2"
        />
        <text
          x="140"
          y="23"
          textAnchor="middle"
          className="fill-[var(--ink)] font-mono text-[9px] font-medium"
        >
          GET /users
        </text>

        {/* Inactive left node */}
        <rect
          x="26"
          y="80"
          width="58"
          height="18"
          rx="4"
          fill="var(--canvas)"
          stroke="var(--line)"
          strokeWidth="1"
        />
        <text
          x="55"
          y="92"
          textAnchor="middle"
          className="fill-[var(--ink-muted)] font-mono text-[8.5px]"
        >
          /health
        </text>

        {/* Center param node */}
        <rect
          x="114"
          y="72"
          width="52"
          height="20"
          rx="5"
          fill="rgb(16 185 129 / 0.14)"
          stroke="var(--signal-emerald)"
          strokeWidth="1.3"
        />
        <text
          x="140"
          y="85"
          textAnchor="middle"
          className="fill-[var(--metric-green)] font-mono text-[9px] font-semibold"
        >
          /:id
        </text>

        {/* Leaf siblings */}
        <rect
          x="54"
          y="126"
          width="62"
          height="20"
          rx="4"
          fill="var(--canvas)"
          stroke="var(--line)"
          strokeWidth="1"
        />
        <text
          x="85"
          y="139"
          textAnchor="middle"
          className="fill-[var(--ink-muted)] font-mono text-[8.5px]"
        >
          /profile
        </text>

        <rect
          x="156"
          y="126"
          width="82"
          height="22"
          rx="5"
          fill="rgb(16 185 129 / 0.18)"
          stroke="var(--signal-emerald)"
          strokeWidth="1.4"
          style={{ animation: "viz-pulse 2.2s ease-in-out infinite" }}
        />
        <text
          x="197"
          y="140"
          textAnchor="middle"
          className="fill-[var(--ink)] font-mono text-[9px] font-semibold"
        >
          /invoices ✓
        </text>
      </svg>
    </VizFrame>
  )
}

/** Contract DTO validation scanner checking fields with animated check/reject strokes. */
export function ContractGateViz() {
  const fields = [
    { label: "email", ok: true, note: "string.email" },
    { label: "name", ok: true, note: "string(1..80)" },
    { label: "age", ok: false, note: "422 int>=0" },
  ]

  return (
    <VizFrame className="flex items-center justify-center">
      <div className="relative z-10 w-60 overflow-hidden rounded-lg border border-line-strong bg-canvas/85 p-3 shadow-sm">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-10 bg-gradient-to-r from-transparent via-[var(--signal-emerald)]/25 to-transparent"
          style={{ animation: "viz-scan 3s linear infinite" }}
        />

        <div className="mb-2 flex items-center justify-between border-b border-line pb-1.5 font-mono text-[10px]">
          <span className="text-[var(--signal-emerald)]">dto.parse(ctx.body)</span>
          <span className="text-ink-muted">422 guard</span>
        </div>

        <div className="relative flex flex-col gap-2">
          {fields.map((field, index) => (
            <div key={field.label} className="flex items-center gap-2 font-mono text-[11px]">
              <svg viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden>
                <title>{field.label}</title>
                {field.ok ? (
                  <path
                    d="M2.5 7.5 L5.8 10.8 L11.5 3.5"
                    fill="none"
                    stroke="var(--metric-green)"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={cssVars({
                      "--viz-dash": "18",
                      strokeDasharray: 18,
                      animation: `viz-trace 3s var(--ease-mechanical) ${0.25 + index * 0.35}s infinite`,
                    })}
                  />
                ) : (
                  <path
                    d="M3.5 3.5 L10.5 10.5 M10.5 3.5 L3.5 10.5"
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    style={cssVars({
                      "--viz-dash": "20",
                      strokeDasharray: 20,
                      animation: `viz-trace 3s var(--ease-mechanical) ${0.25 + index * 0.35}s infinite`,
                    })}
                  />
                )}
              </svg>

              <span className="text-ink">{field.label}</span>
              <span
                className={cn("ml-auto text-[10px]", field.ok ? "text-ink-muted" : "text-rose-400")}
              >
                {field.note}
              </span>
            </div>
          ))}
        </div>
      </div>
    </VizFrame>
  )
}

/** Forward saga steps with reverse animated SVG compensation return arcs. */
export function SagaUnwindViz() {
  return (
    <VizFrame>
      <svg viewBox="0 0 280 168" className="relative z-10 h-full w-full" aria-hidden>
        <title>Workflow saga forward path and LIFO reverse compensation</title>

        {/* Forward rails */}
        <path
          d="M 52 62 L 122 62"
          fill="none"
          stroke="var(--signal-emerald)"
          strokeWidth="1.6"
          style={cssVars({
            "--viz-dash": "70",
            strokeDasharray: 70,
            animation: "viz-trace 4.4s ease-out infinite",
          })}
        />
        <path
          d="M 158 62 L 222 62"
          fill="none"
          stroke="#f43f5e"
          strokeWidth="1.6"
          strokeDasharray="3 3"
        />

        {/* Reverse compensation arc (charge -> reserve) */}
        <path
          d="M 232 82 C 216 130, 68 130, 44 82"
          fill="none"
          stroke="#f59e0b"
          strokeWidth="1.75"
          strokeLinecap="round"
          style={cssVars({
            "--viz-dash": "240",
            strokeDasharray: 240,
            animation: "viz-trace 4.4s ease-in-out 0.9s infinite",
          })}
        />
        <circle r="3.2" fill="#fbbf24">
          <animateMotion
            dur="2.8s"
            begin="0.6s"
            repeatCount="indefinite"
            path="M 232 82 C 216 130, 68 130, 44 82"
          />
        </circle>

        {/* Step Nodes */}
        <g>
          <rect
            x="16"
            y="46"
            width="58"
            height="32"
            rx="6"
            fill="var(--canvas)"
            stroke="var(--signal-emerald)"
            strokeWidth="1.4"
          />
          <text
            x="45"
            y="61"
            textAnchor="middle"
            className="fill-[var(--ink)] font-mono text-[8.5px]"
          >
            reserve
          </text>
          <text
            x="45"
            y="72"
            textAnchor="middle"
            className="fill-[var(--metric-green)] font-mono text-[7.5px]"
          >
            undo ✓
          </text>
        </g>

        <g>
          <rect
            x="110"
            y="46"
            width="60"
            height="32"
            rx="6"
            fill="var(--canvas)"
            stroke="var(--signal-emerald)"
            strokeWidth="1.4"
          />
          <text
            x="140"
            y="61"
            textAnchor="middle"
            className="fill-[var(--ink)] font-mono text-[8.5px]"
          >
            charge
          </text>
          <text
            x="140"
            y="72"
            textAnchor="middle"
            className="fill-[var(--metric-green)] font-mono text-[7.5px]"
          >
            undo ✓
          </text>
        </g>

        <g>
          <rect
            x="206"
            y="46"
            width="58"
            height="32"
            rx="6"
            fill="rgb(244 63 94 / 0.14)"
            stroke="#f43f5e"
            strokeWidth="1.4"
            style={{ animation: "viz-pulse 2s ease-in-out infinite" }}
          />
          <text
            x="235"
            y="61"
            textAnchor="middle"
            className="fill-[var(--ink)] font-mono text-[8.5px]"
          >
            notify
          </text>
          <text
            x="235"
            y="72"
            textAnchor="middle"
            fill="#fda4af"
            className="font-mono text-[7.5px]"
          >
            fail ✕
          </text>
        </g>

        <text
          x="140"
          y="142"
          textAnchor="middle"
          fill="#fbbf24"
          className="font-mono text-[8.5px] uppercase tracking-wider"
        >
          reverse LIFO compensation
        </text>
      </svg>
    </VizFrame>
  )
}

/** One event broadcast fanning out across 3 subscriber pods over a bridge. */
export function FanOutViz() {
  const lanes = [
    { d: "M 42 84 C 115 84, 152 34, 224 34", pod: "pod-01", delay: "0s" },
    { d: "M 42 84 C 115 84, 152 84, 224 84", pod: "pod-02", delay: "0.35s" },
    { d: "M 42 84 C 115 84, 152 134, 224 134", pod: "pod-03", delay: "0.7s" },
  ]

  return (
    <VizFrame>
      <svg viewBox="0 0 280 168" className="relative z-10 h-full w-full" aria-hidden>
        <title>One emit fanning out across distributed instances</title>

        {lanes.map((lane, index) => {
          const cy = index === 0 ? 34 : index === 1 ? 84 : 134
          return (
            <g key={lane.pod}>
              <path d={lane.d} fill="none" stroke="var(--line-strong)" strokeWidth="1.2" />
              <path
                d={lane.d}
                fill="none"
                stroke="var(--signal-emerald)"
                strokeWidth="1.6"
                style={cssVars({
                  "--viz-dash": "240",
                  strokeDasharray: 240,
                  animation: `viz-trace 3.6s var(--ease-mechanical) ${index * 0.25}s infinite`,
                })}
              />
              <circle r="3.3" fill="var(--metric-green)">
                <animateMotion
                  dur="2.1s"
                  begin={lane.delay}
                  repeatCount="indefinite"
                  path={lane.d}
                />
              </circle>
              <rect
                x="212"
                y={cy - 10}
                width="52"
                height="20"
                rx="5"
                fill="var(--canvas)"
                stroke="var(--signal-emerald)"
                strokeOpacity="0.65"
                strokeWidth="1.2"
              />
              <text
                x="238"
                y={cy + 3}
                textAnchor="middle"
                className="fill-[var(--ink)] font-mono text-[8px]"
              >
                {lane.pod}
              </text>
            </g>
          )
        })}

        {/* Emitter origin */}
        <circle
          cx="42"
          cy="84"
          r="18"
          fill="none"
          stroke="var(--signal-emerald)"
          strokeOpacity="0.55"
          strokeWidth="1"
          style={{ animation: "viz-pulse 2.2s ease-in-out infinite" }}
        />
        <circle
          cx="42"
          cy="84"
          r="9"
          fill="var(--signal-emerald)"
          stroke="var(--canvas)"
          strokeWidth="2"
        />
        <text
          x="42"
          y="113"
          textAnchor="middle"
          className="fill-[var(--metric-green)] font-mono text-[8px] font-semibold"
        >
          emit()
        </text>
      </svg>
    </VizFrame>
  )
}

/** Isolated AsyncLocalStorage request lanes partitioned strictly per tenant. */
export function TenantLanesViz() {
  const lanes = [
    { name: "acme", y: 40, dur: "2.1s", begin: "0s" },
    { name: "globex", y: 84, dur: "2.6s", begin: "0.4s" },
    { name: "initech", y: 128, dur: "1.9s", begin: "0.8s" },
  ]

  return (
    <VizFrame>
      <svg viewBox="0 0 280 168" className="relative z-10 h-full w-full" aria-hidden>
        <title>Isolated tenant execution lanes with scoped tokens</title>

        {lanes.map((lane) => {
          const track = `M 84 ${lane.y} L 252 ${lane.y}`
          return (
            <g key={lane.name}>
              <rect
                x="18"
                y={lane.y - 11}
                width="58"
                height="22"
                rx="5"
                fill="rgb(16 185 129 / 0.1)"
                stroke="var(--signal-emerald)"
                strokeOpacity="0.5"
                strokeWidth="1.1"
              />
              <text
                x="47"
                y={lane.y + 3}
                textAnchor="middle"
                className="fill-[var(--ink)] font-mono text-[9px] font-medium uppercase"
              >
                {lane.name}
              </text>

              <path d={track} stroke="var(--line-strong)" strokeWidth="1.5" />
              <rect
                x="236"
                y={lane.y - 5}
                width="20"
                height="10"
                rx="3"
                fill="var(--canvas)"
                stroke="var(--metric-green)"
                strokeWidth="1.1"
              />
              <circle r="4" fill="var(--metric-green)">
                <animateMotion
                  dur={lane.dur}
                  begin={lane.begin}
                  repeatCount="indefinite"
                  path={track}
                />
              </circle>
            </g>
          )
        })}
      </svg>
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
