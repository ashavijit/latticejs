import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Reveal } from "@/components/ui/reveal"
import { site } from "@/lib/site"

/**
 * The conversion closer.
 *
 * The one place the site carries an image: a warm-to-teal gradient wash behind the card.
 * It is always dark regardless of theme, so its foreground colors are fixed rather than
 * themed — the rest of the page inverts around it.
 */
export function Cta() {
  return (
    <section className="mx-auto w-full max-w-[1200px] px-6 py-24">
      <Reveal>
        <Card variant="aurora" className="overflow-hidden p-10 sm:p-14">
          <div className="flex max-w-xl flex-col gap-6">
            <p className="flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-bone">
              <span aria-hidden className="inline-block size-[6px] rounded-full bg-[#ee6018]" />
              Build with us
            </p>

            <h2 className="text-heading font-normal tracking-[-1.12px] text-bone">
              Start from the graph, not from the folder structure.
            </h2>

            <p className="text-body text-bone/75">
              Read the canon, scaffold with the CLI, and let <code>lattice doctor</code> tell you
              what your architecture actually looks like before it reaches review.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <Button
                href="/docs"
                className="bg-bone text-[#101010] hover:bg-chalk"
                trailing={<ArrowRight className="size-4" />}
              >
                Read the docs
              </Button>

              <a
                href={site.repo}
                target="_blank"
                rel="noreferrer noopener"
                className="border border-bone/35 px-[14px] py-[10px] text-body-sm text-bone hover:border-bone"
              >
                View on GitHub
              </a>
            </div>
          </div>
        </Card>
      </Reveal>
    </section>
  )
}
