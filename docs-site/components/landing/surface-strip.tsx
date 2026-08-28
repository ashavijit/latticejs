import { Marquee } from "@/components/ui/marquee"
import { surfaces } from "@/lib/landing"

/** What ships, drifting past in the negative space between sections. */
export function SurfaceStrip() {
  return (
    <div className="border-y border-line py-10">
      <Marquee>
        {surfaces.map((surface) => (
          <span
            key={surface}
            className="whitespace-nowrap px-8 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted"
          >
            {surface}
          </span>
        ))}
      </Marquee>
    </div>
  )
}
