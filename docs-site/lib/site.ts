/** Site-wide constants. */
export const site = {
  name: "LatticeJS",
  wordmark: "LATTICE",
  tagline: "A modular TypeScript application runtime built around a first-class Application Graph.",
  description:
    "LatticeJS is a modular TypeScript application runtime: NestJS-class capability, built around a first-class Application Graph instead of scattered decorator metadata.",
  repo: "https://github.com/ashavijit/latticejs",
  url: "https://latticejs.avijits.in",
  version: "0.1.0",
} as const

export const navLinks: readonly { label: string; href: string }[] = [
  { label: "Docs", href: "/docs" },
  { label: "Why LatticeJS", href: "/why-latticejs" },
  { label: "Architecture", href: "/architecture" },
  { label: "Examples", href: "/examples" },
  { label: "Benchmarks", href: "/benchmarks" },
  { label: "Status", href: "/status" },
  { label: "Components", href: "/components" },
  { label: "Writing", href: "/blogs" },
]

export const footerColumns: readonly {
  heading: string
  links: readonly { label: string; href: string }[]
}[] = [
  {
    heading: "Core & Adapters",
    links: [
      { label: "latticejs-core", href: "/docs/packages/core" },
      { label: "latticejs-http", href: "/docs/packages/http" },
      { label: "latticejs-data", href: "/docs/packages/data" },
      { label: "latticejs-events", href: "/docs/packages/events" },
      { label: "latticejs-cli", href: "/docs/packages/cli" },
      { label: "latticejs-devtools", href: "/docs/packages/devtools" },
      { label: "Official Adapters", href: "/docs/adapters/readme" },
    ],
  },
  {
    heading: "Getting Started",
    links: [
      { label: "Why LatticeJS & Team", href: "/why-latticejs" },
      { label: "Framework Comparison", href: "/why-latticejs#compare" },
      { label: "Quickstart", href: "/docs/getting-started/quickstart" },
      { label: "Project Structure", href: "/docs/getting-started/project-structure" },
      { label: "Reference Examples", href: "/examples" },
      { label: "UI Component Kit", href: "/components" },
    ],
  },
  {
    heading: "Engineering & ADRs",
    links: [
      { label: "CANON", href: "/docs/reference/canon" },
      { label: "Framework Guide", href: "/docs/guides/framework-guide" },
      { label: "Testing Guide", href: "/docs/guides/testing" },
      { label: "Performance Budget", href: "/docs/guides/performance" },
      { label: "Release Process", href: "/docs/guides/release" },
      { label: "Decisions (ADR)", href: "/docs/adr/readme" },
    ],
  },
  {
    heading: "Writing & Status",
    links: [
      { label: "Package Status", href: "/status" },
      { label: "Roadmap", href: "/docs/plan/02-roadmap" },
      { label: "Simple HTTP server", href: "/blogs/simple-http-server" },
      { label: "Productionizing it", href: "/blogs/productionize-it" },
      { label: "An OTT backend", href: "/blogs/building-an-ott-app" },
      { label: "A financial app", href: "/blogs/building-a-financial-app" },
    ],
  },
]

export interface SiteMetric {
  readonly label: string
  readonly value: string
  readonly unit?: string
  readonly badge: string
  readonly delta: string
  readonly budgetLabel: string
  readonly budgetPct: number
  readonly source: string
  readonly trend?: readonly number[]
  readonly tone?: "emerald" | "green"
}

export const metrics: readonly SiteMetric[] = [
  {
    label: "Cold start",
    value: "27.6",
    unit: "ms",
    badge: "PASS · < 100ms",
    delta: "-55% vs baseline",
    budgetLabel: "27.6% of 100ms budget",
    budgetPct: 28,
    source: "benchmarks/cold-start.mjs · median 7 runs",
    trend: [62, 48, 41, 36, 31, 29, 27.6],
    tone: "green",
  },
  {
    label: "HTTP overhead",
    value: "14",
    unit: "%",
    badge: "PASS · <= 15%",
    delta: "vs raw node:http",
    budgetLabel: "2KB payload · 50 conn / 5s",
    budgetPct: 93,
    source: "benchmarks/http-overhead.mjs · autocannon",
    trend: [61.6, 48, 33, 26.5, 21, 17, 14],
    tone: "green",
  },
  {
    label: "Test suite",
    value: "427",
    unit: "passing",
    badge: "40 / 40 FILES",
    delta: "6 env-gated skipped",
    budgetLabel: "100% non-skipped passing",
    budgetPct: 100,
    source: "pnpm verify · vitest run",
    trend: [104, 168, 236, 302, 369, 408, 427],
    tone: "emerald",
  },
  {
    label: "Core runtime deps",
    value: "0",
    unit: "external",
    badge: "ZERO DEPS",
    delta: "node:* built-ins only",
    budgetLabel: "0 transitive CVEs in core",
    budgetPct: 4,
    source: "packages/core/package.json",
    trend: [0, 0, 0, 0, 0, 0, 0],
    tone: "emerald",
  },
]
