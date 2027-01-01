"use client"

import { useId, useState } from "react"
import { cn } from "@/lib/utils"

/**
 * Interactive oxidized-rust area sparkline with subtle guide line, glowing endpoint,
 * and point inspection on hover.
 */
export function Sparkline({
  points,
  tone = "green",
  unit = "",
  className,
}: {
  /** Raw values; scaled to fit the viewbox cleanly. */
  points: readonly number[]
  tone?: "emerald" | "green" | "orange"
  unit?: string
  className?: string
}) {
  const gradId = useId()
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const width = 140
  const height = 44
  const padY = 6
  const max = Math.max(...points)
  const min = Math.min(...points)
  const isFlat = max === min
  const span = max - min || 1

  const coords = points.map((value, index) => {
    const x = (index / Math.max(1, points.length - 1)) * width
    const y = isFlat ? height * 0.68 : height - padY - ((value - min) / span) * (height - padY * 2)
    return { x, y, value }
  })

  const path = coords
    .map((pt, index) => `${index === 0 ? "M" : "L"}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ")
  const last = coords[coords.length - 1]
  const first = coords[0]
  const areaPath =
    first && last
      ? `${path} L${last.x.toFixed(1)} ${height} L${first.x.toFixed(1)} ${height} Z`
      : ""

  const strokeHex = tone === "emerald" || tone === "orange" ? "#ea580c" : "#fb923c"
  const activePt = hoverIdx !== null ? coords[hoverIdx] : last

  return (
    <div className={cn("relative flex flex-col gap-1.5", className)}>
      <svg
        aria-hidden
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-11 w-full overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={strokeHex} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeHex} stopOpacity="0" />
          </linearGradient>
        </defs>

        <line
          x1="0"
          y1={height * 0.5}
          x2={width}
          y2={height * 0.5}
          stroke="var(--line)"
          strokeDasharray="2 3"
          strokeWidth="1"
        />

        {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}

        <path
          d={path}
          fill="none"
          stroke={strokeHex}
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            strokeDasharray: 260,
            animation: "draw-line 1.1s cubic-bezier(0.22, 1, 0.36, 1) both",
          }}
        />

        {coords.map((pt, index) => (
          <g
            key={`${pt.x}-${pt.value}`}
            onMouseEnter={() => setHoverIdx(index)}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <circle cx={pt.x} cy={pt.y} r="8" fill="transparent" className="cursor-pointer" />
            {hoverIdx === index ? (
              <circle
                cx={pt.x}
                cy={pt.y}
                r="3.2"
                fill="#faf6f4"
                stroke={strokeHex}
                strokeWidth="1.5"
              />
            ) : null}
          </g>
        ))}

        {last ? (
          <>
            <circle cx={last.x} cy={last.y} r="5.5" fill={strokeHex} fillOpacity="0.22" />
            <circle cx={last.x} cy={last.y} r="2.6" fill={strokeHex} />
          </>
        ) : null}
      </svg>

      <div className="flex items-center justify-between font-mono text-[10px] text-ink-faint">
        <span>{hoverIdx !== null ? `Sample #${hoverIdx + 1}` : "Baseline -> Current"}</span>
        <span className="tabular-nums text-signal-emerald">
          {activePt ? `${activePt.value}${unit ? ` ${unit}` : ""}` : ""}
        </span>
      </div>
    </div>
  )
}
