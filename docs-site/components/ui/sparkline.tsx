import { cn } from "@/lib/utils"

/**
 * A 1px data stroke, drawn on mount.
 *
 * Stroke color is the only place chromatic accent is allowed to carry meaning: orange for
 * a negative or in-flight trend, green for a healthy one.
 */
export function Sparkline({
  points,
  tone = "green",
  className,
}: {
  /** Raw values; scaled to fit the viewbox, so callers pass real numbers. */
  points: readonly number[]
  tone?: "emerald" | "green" | "orange"
  className?: string
}) {
  const width = 120
  const height = 40
  const max = Math.max(...points)
  const min = Math.min(...points)
  const span = max - min || 1

  const path = points
    .map((value, index) => {
      const x = (index / (points.length - 1)) * width
      const y = height - ((value - min) / span) * (height - 4) - 2
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(" ")

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("h-10 w-full", className)}
    >
      <path
        d={path}
        fill="none"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={
          tone === "emerald" || tone === "orange" ? "stroke-signal-emerald" : "stroke-metric-green"
        }
        style={{
          strokeDasharray: 240,
          animation: "draw-line 1.2s cubic-bezier(0.4, 0, 0.2, 1) both",
        }}
      />
    </svg>
  )
}
