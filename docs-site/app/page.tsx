import { CapabilityGrid } from "@/components/landing/capability-grid"
import { CodeShowcase } from "@/components/landing/code-showcase"
import { Cta } from "@/components/landing/cta"
import { Hero } from "@/components/landing/hero"
import { MetricsBand } from "@/components/landing/metrics-band"
import { Section } from "@/components/landing/section"
import { ShowcaseGrid } from "@/components/landing/showcase-grid"
import { SurfaceStrip } from "@/components/landing/surface-strip"

/** The landing page is composition only — every band is a section component. */
export default function HomePage() {
  return (
    <>
      <Hero />
      <SurfaceStrip />

      <Section
        eyebrow="Capabilities"
        pulse
        title="Six packages, one representation."
        lede="Each package contributes nodes to the same graph, which is why the router, the container, the OpenAPI document and the doctor never disagree about what your application contains."
      >
        <CapabilityGrid />
      </Section>

      <Section
        eyebrow="Mechanisms"
        pulse
        title="What the framework is actually doing."
        lede="Six diagrams, each one a mechanism you can read the implementation of — resolution order, path matching, validation, compensation, fan-out and tenant isolation."
      >
        <ShowcaseGrid />
      </Section>

      <Section
        eyebrow="The loop"
        title="Declare it once. Inspect it anywhere."
        lede="Decorators and defineX() functions produce structurally identical nodes, so the same application can be authored either way and read back the same."
      >
        <CodeShowcase />
      </Section>

      <Section
        eyebrow="Measured"
        title="Numbers the repository can defend."
        lede="Benchmarks run in CI against raw node:http on the same machine, with the budget printed on every run — including the runs that miss it."
        className="pb-0"
      >
        <MetricsBand />
      </Section>

      <Cta />
    </>
  )
}
