/** Site-wide constants. Anything that would otherwise be typed twice lives here. */
export const site = {
  name: "LatticeJS",
  wordmark: "LATTICE",
  tagline: "A modular TypeScript application runtime built around a first-class Application Graph.",
  description:
    "LatticeJS is a modular TypeScript application runtime: NestJS-class capability, built around a first-class Application Graph instead of scattered decorator metadata.",
  repo: "https://github.com/ashavijit/latticejs",
  url: "https://latticejs.dev",
} as const

/** Top navigation. The docs entry is resolved at render time to the first doc page. */
export const navLinks: readonly { label: string; href: string }[] = [
  { label: "Docs", href: "/docs" },
  { label: "Writing", href: "/blogs" },
  { label: "Packages", href: "/docs/packages/core" },
  { label: "Guides", href: "/docs/guides/framework-guide" },
  { label: "Status", href: "/docs/plan/status" },
  { label: "Decisions", href: "/docs/adr/readme" },
]

/** Footer columns, rendered by mapping — no hand-built column markup. */
export const footerColumns: readonly {
  heading: string
  links: readonly { label: string; href: string }[]
}[] = [
  {
    heading: "Packages",
    links: [
      { label: "core", href: "/docs/packages/core" },
      { label: "http", href: "/docs/packages/http" },
      { label: "data", href: "/docs/packages/data" },
      { label: "events", href: "/docs/packages/events" },
      { label: "cli", href: "/docs/packages/cli" },
      { label: "devtools", href: "/docs/packages/devtools" },
    ],
  },
  {
    heading: "Guides",
    links: [
      { label: "Framework guide", href: "/docs/guides/framework-guide" },
      { label: "API design", href: "/docs/guides/api-design" },
      { label: "Code guide", href: "/docs/guides/codeguide" },
      { label: "Testing", href: "/docs/guides/testing" },
      { label: "Performance", href: "/docs/guides/performance" },
    ],
  },
  {
    heading: "Writing",
    links: [
      { label: "Simple HTTP server", href: "/blogs/simple-http-server" },
      { label: "Productionizing it", href: "/blogs/productionize-it" },
      { label: "An OTT backend", href: "/blogs/building-an-ott-app" },
      { label: "A financial app", href: "/blogs/building-a-financial-app" },
    ],
  },
  {
    heading: "Project",
    links: [
      { label: "Canon", href: "/docs/reference/canon" },
      { label: "Status", href: "/docs/plan/status" },
      { label: "Roadmap", href: "/docs/plan/02-roadmap" },
      { label: "Decisions", href: "/docs/adr/readme" },
      { label: "Contributing", href: "/docs/guides/contributing" },
    ],
  },
]

/**
 * Headline numbers shown on the landing page.
 *
 * Measured, not marketing: each value is one the repository can defend — see
 * `docs/plan/STATUS.md`.
 */
export const metrics: readonly {
  label: string
  value: string
  unit?: string
  trend?: readonly number[]
  tone?: "orange" | "green"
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
    value: "302",
    unit: "green in CI",
    trend: [104, 168, 212, 236, 254, 287, 302],
    tone: "green",
  },
  {
    label: "Core dependencies",
    value: "0",
    unit: "runtime",
    trend: [0, 0, 0, 0, 0, 0, 0],
    tone: "orange",
  },
]
