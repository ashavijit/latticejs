import { Sparkline } from "@/components/ui/sparkline"
import { cn } from "@/lib/utils"

/**
 * One data cell: monospaced label, large flat value, optional sparkline.
 *
 * No background — the hairline divider and the padding do the work, which is what keeps a
 * grid of these reading as an instrument panel rather than a set of boxes.
 */
export function MetricTile({
  label,
  value,
  unit,
  trend,
  tone = "green",
  className,
}: {
  label: string
  value: string
  unit?: string
  trend?: readonly number[]
  tone?: "orange" | "green"
  className?: string
}) {
  return (
    <div className={cn("flex flex-col gap-3 border-line p-5", className)}>
      <p className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle">
        {label}
      </p>

      <p className="flex items-baseline gap-2 text-heading font-normal tracking-[-1.12px] text-ink">
        {value}
        {unit !== undefined ? (
          <span className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
            {unit}
          </span>
        ) : null}
      </p>

      {trend !== undefined ? <Sparkline points={trend} tone={tone} /> : null}
    </div>
  )
}
