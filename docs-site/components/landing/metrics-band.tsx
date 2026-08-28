import { MetricTile } from "@/components/ui/metric-tile"
import { Reveal } from "@/components/ui/reveal"
import { metrics } from "@/lib/site"

/** The instrument panel: measured numbers, each one the repository can defend. */
export function MetricsBand() {
  return (
    <div className="grid divide-line border-y border-line sm:grid-cols-2 sm:divide-x lg:grid-cols-4">
      {metrics.map((metric, index) => (
        <Reveal key={metric.label} delay={index * 60}>
          <MetricTile
            label={metric.label}
            value={metric.value}
            unit={metric.unit}
            trend={metric.trend}
            tone={metric.tone}
            className="border-b sm:border-b-0"
          />
        </Reveal>
      ))}
    </div>
  )
}
