import { ArrowRight } from "lucide-react"
import { Card } from "@/components/ui/card"
import { RichText } from "@/components/ui/rich-text"
import { Reveal } from "@/components/ui/reveal"
import { iconFor } from "@/lib/icons"
import { capabilities } from "@/lib/landing"

/** Feature cards — implied by their hairline border, never by a fill. */
export function CapabilityGrid() {
  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {capabilities.map((capability, index) => {
        const Icon = iconFor(capability.icon)

        return (
          <Reveal key={capability.title} delay={index * 60} className="h-full">
            <Card href={capability.href} variant="wash" className="h-full">
              <div className="flex h-full flex-col gap-4">
                <Icon className="size-5 text-signal-orange" />

                <h3 className="text-body text-ink">{capability.title}</h3>

                <RichText text={capability.body} className="text-body-sm text-ink-muted" />

                <span className="mt-auto flex items-center gap-2 pt-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle group-hover:text-ink">
                  Read more
                  <ArrowRight className="size-3 transition-transform duration-150 ease-mechanical group-hover:translate-x-1" />
                </span>
              </div>
            </Card>
          </Reveal>
        )
      })}
    </div>
  )
}
