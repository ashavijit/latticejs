import { Sparkline } from "@/components/ui/sparkline"
import { cn } from "@/lib/utils"

/**
 * Architectural instrument tile displaying a verified framework figure, budget headroom gauge,
 * interactive trend sparkline, and its exact reproducible script source in the repository.
 */
export function MetricTile({
  label,
  value,
  unit,
  badge,
  delta,
  budgetLabel,
  budgetPct,
  source,
  trend,
  tone = "green",
  className,
}: {
  label: string
  value: string
  unit?: string
  badge?: string
  delta?: string
  budgetLabel?: string
  budgetPct?: number
  source?: string
  trend?: readonly number[]
  tone?: "emerald" | "green" | "orange"
  className?: string
}) {
  return (
    <div
      className={cn(
        "group flex flex-col justify-between gap-4 border-line bg-well/45 p-5 transition-colors hover:bg-raised/65",
        className,
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle">
            {label}
          </p>
          {badge !== undefined ? (
            <span className="rounded-full border border-signal-emerald/35 bg-signal-emerald/10 px-2 py-0.5 font-mono text-[10px] font-medium text-signal-emerald">
              {badge}
            </span>
          ) : null}
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <p className="flex items-baseline gap-1.5 text-heading font-normal tracking-[-1.12px] tabular-nums text-ink">
            <span>{value}</span>
            {unit !== undefined ? (
              <span className="font-mono text-xs tracking-normal text-ink-muted">{unit}</span>
            ) : null}
          </p>
          {delta !== undefined ? (
            <span className="font-mono text-[11px] text-metric-green">{delta}</span>
          ) : null}
        </div>

        {budgetPct !== undefined ? (
          <div className="flex flex-col gap-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#9a3412] to-[#fb923c]"
                style={{ width: `${Math.max(4, Math.min(100, budgetPct))}%` }}
              />
            </div>
            {budgetLabel !== undefined ? (
              <span className="font-mono text-[10px] text-ink-muted">{budgetLabel}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        {trend !== undefined ? <Sparkline points={trend} tone={tone} unit={unit} /> : null}
        {source !== undefined ? (
          <p className="truncate border-t border-line pt-2.5 font-mono text-[10px] text-ink-faint">
            {source}
          </p>
        ) : null}
      </div>
    </div>
  )
}
