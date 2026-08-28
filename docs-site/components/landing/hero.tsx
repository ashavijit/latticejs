import { ArrowRight } from "lucide-react"
import { GraphPanel } from "@/components/landing/graph-panel"
import { Button } from "@/components/ui/button"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"

/** Two-column split: the claim on the left, the product on the right. */
export function Hero() {
  return (
    <section className="mx-auto w-full max-w-[1200px] px-6 pb-24 pt-20">
      <div className="grid items-center gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-8">
          <Reveal className="flex flex-col gap-6">
            <Eyebrow pulse>TypeScript application runtime</Eyebrow>

            <h1 className="text-[44px] font-normal leading-[1.05] tracking-[-1.6px] text-ink sm:text-[56px] sm:tracking-[-2.2px] lg:text-display lg:tracking-[-2.88px]">
              The application graph is the framework.
            </h1>

            <p className="max-w-lg text-body text-ink-muted">
              LatticeJS lowers your modules, providers, routes, events, workflows and queues into
              one serializable graph — then wires, validates, documents and inspects your
              application from it. NestJS-class capability, without the metadata archaeology.
            </p>
          </Reveal>

          <Reveal delay={80} className="flex flex-wrap items-center gap-4">
            <Button href="/docs" variant="solid" trailing={<ArrowRight className="size-4" />}>
              Read the docs
            </Button>
            <Button href="/docs/reference/canon" variant="ghost" className="h-10">
              The canon
            </Button>
          </Reveal>

          <Reveal delay={140}>
            <p className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
              npm i latticejs · node ≥ 20.11 · standard decorators, no reflect-metadata
            </p>
          </Reveal>
        </div>

        <Reveal delay={60} className="min-w-0">
          <GraphPanel />
        </Reveal>
      </div>
    </section>
  )
}
