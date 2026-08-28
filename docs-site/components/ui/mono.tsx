import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * A 6px status mark.
 *
 * Chromatic color is data-voice, never chrome: orange means live or in-progress, green
 * means a healthy metric.
 */
export function StatusPulse({
  tone = "orange",
  className,
}: {
  tone?: "orange" | "green"
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-[6px] shrink-0 rounded-full",
        tone === "orange" ? "bg-signal-orange" : "bg-metric-green",
        className,
      )}
    />
  )
}

/**
 * The instrument voice: monospaced, uppercase, 12px.
 *
 * Every eyebrow, column header and status tag on the site goes through this component —
 * seeing Mono is how a reader knows they are looking at a system surface.
 */
export function Eyebrow({
  children,
  pulse,
  tone = "orange",
  className,
}: {
  children: ReactNode
  pulse?: boolean
  tone?: "orange" | "green"
  className?: string
}) {
  return (
    <p
      className={cn(
        "flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle",
        className,
      )}
    >
      {pulse === true ? <StatusPulse tone={tone} /> : null}
      {children}
    </p>
  )
}
