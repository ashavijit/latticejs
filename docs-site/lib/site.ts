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

export const metrics: readonly {
  label: string
  value: string
  unit?: string
  trend?: readonly number[]
  tone?: "emerald" | "green"
}[] = [
  {
    label: "Cold start",
    value: "27.6",
    unit: "ms / budget 100",
    trend: [62, 48, 41, 36, 31, 29, 27.6],
    tone: "green",
  },
  {
    label: "HTTP overhead",
    value: "14",
    unit: "% over raw node:http",
    trend: [61.6, 48, 33, 26.5, 21, 17, 14],
    tone: "green",
  },
  {
    label: "Tests",
    value: "427",
    unit: "passing / 40 files",
    trend: [104, 168, 236, 302, 369, 408, 427],
    tone: "emerald",
  },
  {
    label: "Core dependencies",
    value: "0",
    unit: "runtime",
    trend: [0, 0, 0, 0, 0, 0, 0],
    tone: "emerald",
  },
]
