import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { RichText } from "@/components/ui/rich-text"
import { Reveal } from "@/components/ui/reveal"
import { VISUALS } from "@/components/visuals"
import { showcases } from "@/lib/landing"

/**
 * Illustrated mechanisms.
 *
 * Each card pairs an animated diagram with the claim it depicts; the visual is chosen by
 * key from the registry, so adding a card is a data edit plus one illustration.
 */
export function ShowcaseGrid() {
  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {showcases.map((showcase, index) => {
        const Visual = VISUALS[showcase.visual]

        return (
          <Reveal key={showcase.title} delay={index * 60} className="h-full">
            <Link
              href={showcase.href}
              className="group flex h-full flex-col gap-5 rounded-[10px] border border-line p-5 hover:border-line-strong"
            >
              <Visual />

              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <h3 className="text-body text-ink">{showcase.title}</h3>
                  <ArrowRight className="ml-auto size-4 shrink-0 text-ink-faint transition-transform duration-150 ease-mechanical group-hover:translate-x-1 group-hover:text-ink" />
                </div>

                <RichText text={showcase.body} className="text-body-sm text-ink-muted" />
              </div>
            </Link>
          </Reveal>
        )
      })}
    </div>
  )
}
