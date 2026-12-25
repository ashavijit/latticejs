import { ArrowRight, Layers, Users } from "lucide-react"
import Link from "next/link"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhAvatarGroup, DhBadge } from "@/components/dh/primitives"
import { CapabilityGrid } from "@/components/landing/capability-grid"
import { DhFaqInteractive } from "@/components/landing/faq-section"
import { Hero } from "@/components/landing/hero"
import { InteractiveArchitecture } from "@/components/landing/interactive-architecture"
import { InteractiveSimulators } from "@/components/landing/interactive-simulators"
import { MetricsBand } from "@/components/landing/metrics-band"
import { Section } from "@/components/landing/section"
import { ShowcaseGrid } from "@/components/landing/showcase-grid"
import { SurfaceStrip } from "@/components/landing/surface-strip"

/** Revamped LatticeJS landing page following the aether-docs ruled emerald architecture. */
export default function HomePage() {
  return (
    <>
      <Hero />
      <SurfaceStrip />
      <InteractiveArchitecture />
      <InteractiveSimulators />

      <Section
        eyebrow="Capabilities"
        pulse
        title={
          <>
            Six packages, <span className="font-pixel text-signal-emerald">one</span>{" "}
            representation.
          </>
        }
        lede="Each package contributes nodes to the same Application Graph, so the router, container, OpenAPI, AsyncAPI, and doctor never disagree about your application."
      >
        <CapabilityGrid />
      </Section>

      <Section
        eyebrow="Mechanisms"
        pulse
        title={
          <>
            What the <span className="font-pixel text-signal-emerald">runtime</span> is actually
            doing.
          </>
        }
        lede="Six live diagrams grounded in the implementation: resolution order, compressed radix matching, schema validation, saga compensation, event fan-out, and tenant isolation."
      >
        <ShowcaseGrid />
      </Section>

      <Section
        eyebrow="Measured"
        title={
          <>
            Numbers the repository can{" "}
            <span className="font-pixel text-signal-emerald">defend</span>.
          </>
        }
        lede="CI benchmarks run against raw node:http with explicit budgets printed on every run."
      >
        <MetricsBand />
      </Section>

      {/* Why LatticeJS · Framework Comparison · Team Behind It Band */}
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner grid gap-6 py-14 sm:py-16 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-2xl border border-line bg-well p-6">
            <div>
              <div className="flex items-center gap-2 font-mono text-xs text-signal-emerald">
                <Layers className="size-4" />
                <span>Why LatticeJS &amp; Comparison</span>
              </div>
              <h3 className="mt-3 text-2xl font-medium tracking-tight text-ink">
                How LatticeJS <span className="font-pixel text-signal-emerald">compares</span> to
                NestJS, Fastify, and Hono
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Zero third-party core runtime dependencies, 5 DI scopes with bootstrap widening
                checks, built-in OpenAPI 3.1 + AsyncAPI 3.0, Outbox + Sagas, and static CI AST
                builds without reflect-metadata.
              </p>
            </div>
            <Link
              href="/why-latticejs#compare"
              className="mt-6 inline-flex items-center gap-1.5 font-mono text-xs font-medium text-signal-emerald hover:underline"
            >
              <span>Read Why LatticeJS &amp; Matrix</span>
              <ArrowRight className="size-3.5" />
            </Link>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-line bg-well p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-mono text-xs text-signal-emerald">
                  <Users className="size-4" />
                  <span>Team Behind LatticeJS</span>
                </span>
                <DhBadge tone="pine">Open Source · MIT</DhBadge>
              </div>
              <h3 className="mt-3 text-2xl font-medium tracking-tight text-ink">
                <span className="font-pixel text-signal-emerald">Engineered</span> by Avijit Sen
                (@ashavijit)
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Designed with strict architectural invariants, codified ADRs, live
                Postgres/Redis/NATS CI containers, and open contributor guides for new adapters
                &amp; examples.
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <DhAvatarGroup
                members={[
                  { initials: "AS", name: "Avijit Sen (@ashavijit)", live: true },
                  { initials: "OSS", name: "Open Source Contributors" },
                ]}
              />
              <Link
                href="/why-latticejs#team"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-signal-emerald hover:underline"
              >
                <span>Meet the Team</span>
                <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <DhFaqInteractive />
      <DhCtaBanner />
    </>
  )
}
