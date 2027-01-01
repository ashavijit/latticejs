import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * The documentation source of truth.
 *
 * Every surface — sidebar, page routes, pager, search, the landing page's counts — reads
 * this module. The markdown under `../docs` is never copied or restated: sections are
 * declared once below, pages are discovered from disk, and titles come from each file's
 * own H1.
 */

const DOCS_ROOT = join(process.cwd(), "..", "docs")

export interface SectionConfig {
  /** URL segment and directory name under `docs/`. */
  readonly slug: string
  readonly label: string
  /** Shown under the section heading in the sidebar and on the docs index. */
  readonly blurb: string
  /** Files listed first, by basename without extension. The rest follow, sorted. */
  readonly order?: readonly string[]
  /** Files to leave out of the site entirely. */
  readonly exclude?: readonly string[]
  /**
   * Extra files relative to `docs/`, merged into the section's own directory listing.
   *
   * Lets a section gather loose top-level documents — `CANON.md` lives at the root of
   * `docs/` because every other file defers to it — without moving them.
   */
  readonly files?: readonly string[]
}

export const SECTIONS: readonly SectionConfig[] = [
  {
    slug: "getting-started",
    label: "Getting Started",
    blurb:
      "Introduction, quickstart, workspace layout, framework comparisons, and runnable example blueprints.",
    order: ["introduction", "quickstart", "project-structure", "comparison", "examples"],
  },
  {
    slug: "concepts",
    label: "Core Concepts",
    blurb:
      "Modules, 5-scope DI, Application Graph IR, lifecycle hooks, routing, contracts, configuration, tenancy, and testing.",
    order: [
      "modules-and-di",
      "application-graph",
      "lifecycle-and-errors",
      "routing-and-pipeline",
      "contracts-and-schemas",
      "configuration-and-context",
      "tenancy-and-isolation",
      "testing-and-hardening",
    ],
  },
  {
    slug: "guides",
    label: "Guides & Tutorials",
    blurb:
      "Step-by-step production guides for Postgres transactions, caching, outbox/sagas, queues, WebSockets, specs, and AOT.",
    order: [
      "database-and-transactions",
      "caching-and-rate-limiting",
      "events-outbox-and-sagas",
      "queues-and-websockets",
      "openapi-and-asyncapi",
      "aot-and-production-deployment",
    ],
  },
  {
    slug: "packages",
    label: "API Reference",
    blurb:
      "Complete public API signatures, parameter types, defaults, exceptions, and examples across all six workspace packages.",
    order: ["core", "http", "data", "events", "cli", "devtools"],
  },
  {
    slug: "adapters",
    label: "Adapters & Plugins",
    blurb:
      "Official HTTP transports (Bun, Fastify, Express), Postgres/Redis drivers, messaging bridges, and custom plugin authoring.",
    order: ["http-adapters", "data-adapters", "messaging-adapters"],
  },
  {
    slug: "reference",
    label: "Architecture & Migration",
    blurb:
      "Architectural canon, design invariants, reproducible benchmarks, performance budgets, and v0.1.0 migration.",
    order: ["architecture-canon", "performance-and-migration"],
  },
]

export interface DocPage {
  /** Route segments after `/docs`, e.g. `["packages", "core"]`. */
  readonly slug: readonly string[]
  readonly href: string
  readonly section: string
  readonly title: string
  /** First paragraph, flattened to plain text. Used for metadata and index cards. */
  readonly description: string
  /** The complete file, as written. */
  readonly source: string
  /**
   * The file without its leading H1.
   *
   * The page header already renders the title, so the heading is dropped here rather than
   * being edited out of the markdown — the source files stay correct on GitHub.
   */
  readonly body: string
  readonly filePath: string
}

export interface DocSection extends SectionConfig {
  readonly pages: readonly DocPage[]
}

export interface Heading {
  readonly depth: 2 | 3
  readonly text: string
  readonly id: string
}

let cache: readonly DocSection[] | undefined

/** Every section with its pages, ordered as configured. Cached per process. */
export function getSections(): readonly DocSection[] {
  if (cache !== undefined) return cache

  cache = SECTIONS.map((section) => {
    const directory = join(DOCS_ROOT, section.slug)
    const scanned = existsSync(directory)
      ? readdirSync(directory)
          .filter((name) => name.endsWith(".md"))
          .filter((name) => !(section.exclude ?? []).includes(basename(name)))
          .map((name) => ({ path: join(directory, name), name }))
      : []

    const extra = (section.files ?? []).map((file) => ({
      path: join(DOCS_ROOT, file),
      name: file.split("/").pop() as string,
    }))

    const sources = [...extra, ...scanned]

    const pages = sources
      .map((source) => toPage(section.slug, source.path, source.name))
      .sort(byConfiguredOrder(section.order))

    return { ...section, pages }
  })

  return cache
}

/** One searchable destination: a page, or a heading within one. */
export interface SearchEntry {
  readonly title: string
  readonly href: string
  /** Section label, shown as the group heading in the palette. */
  readonly section: string
  /** For headings, the page they belong to. */
  readonly page?: string
  readonly kind: "page" | "heading"
}

/**
 * The command palette's index.
 *
 * Deliberately small: titles, section labels and heading anchors, with no page bodies —
 * this crosses to the client, and shipping the entire documentation corpus to make a
 * search box work would cost more than the search is worth.
 */
export function getSearchIndex(): readonly SearchEntry[] {
  return getSections().flatMap((section) =>
    section.pages.flatMap((page) => [
      { title: page.title, href: page.href, section: section.label, kind: "page" as const },
      ...getHeadings(page.body)
        .filter((heading) => heading.depth === 2)
        .map((heading) => ({
          title: heading.text,
          href: `${page.href}#${heading.id}`,
          section: section.label,
          page: page.title,
          kind: "heading" as const,
        })),
    ]),
  )
}

/** Flat list of every page, in sidebar order — the pager walks this. */
export function getAllPages(): readonly DocPage[] {
  return getSections().flatMap((section) => section.pages)
}

export function findPage(slug: readonly string[]): DocPage | undefined {
  const href = `/docs/${slug.join("/")}`
  return getAllPages().find((page) => page.href === href)
}

/** Previous and next page in reading order, for the footer pager. */
export function getPager(page: DocPage): {
  previous: DocPage | undefined
  next: DocPage | undefined
} {
  const all = getAllPages()
  const index = all.findIndex((entry) => entry.href === page.href)
  return { previous: all[index - 1], next: all[index + 1] }
}

/**
 * Extracts the H2/H3 outline for the on-page table of contents.
 *
 * Ids match `rehype-slug`'s algorithm so anchors line up with the rendered headings, and
 * fenced code blocks are stripped first so a `# comment` inside an example is never
 * mistaken for a heading.
 */
export function getHeadings(source: string): readonly Heading[] {
  const withoutCode = source.replace(/```[\s\S]*?```/g, "")
  const headings: Heading[] = []
  const seen = new Map<string, number>()

  for (const line of withoutCode.split("\n")) {
    const match = /^(#{2,3})\s+(.+?)\s*$/.exec(line)
    if (match === null) continue
    const text = stripInline(match[2] as string)
    const base = slugify(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    const id = count === 0 ? base : `${base}-${count}`
    headings.push({ depth: (match[1] as string).length as 2 | 3, text, id })
  }

  return headings
}

/**
 * Maps a markdown link target from the repository docs onto a site route.
 *
 * The docs link to each other with relative paths (`../plan/STATUS.md`,
 * `docs/CANON.md`), which only resolve on GitHub. Matching by path suffix — then by
 * basename — turns those into real routes without touching the source files.
 */
export function resolveDocHref(target: string): string | undefined {
  const [path, hash] = target.split("#")
  const normalized = (path ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^(\.\.\/)+/, "")
    .replace(/^docs\//, "")

  if (normalized.length === 0) return hash === undefined ? undefined : `#${hash}`

  const pages = getAllPages()
  const suffix = `/${normalized}`.toLowerCase()
  const match =
    pages.find((page) => page.filePath.replace(/\\/g, "/").toLowerCase().endsWith(suffix)) ??
    pages.find(
      (page) =>
        page.filePath.split("/").pop()?.toLowerCase() ===
        normalized.split("/").pop()?.toLowerCase(),
    )

  if (match === undefined) return undefined
  return hash === undefined ? match.href : `${match.href}#${hash}`
}

/** GitHub-style anchor ids — the same transform `rehype-slug` applies. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
}

function toPage(section: string, filePath: string, fileName: string): DocPage {
  const source = readFileSync(filePath, "utf8")
  const slug = [section, basename(fileName).toLowerCase()]

  return {
    slug,
    href: `/docs/${slug.join("/")}`,
    section,
    title: extractTitle(source, basename(fileName)),
    description: extractDescription(source),
    source,
    body: source.replace(/^#\s+.+\r?\n/m, ""),
    filePath,
  }
}

function extractTitle(source: string, fallback: string): string {
  const match = /^#\s+(.+)$/m.exec(source)
  return match === null ? fallback : stripInline(match[1] as string)
}

function extractDescription(source: string): string {
  const body = source
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .join("\n")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^>.*$/gm, "")
    .trim()

  const paragraph = body.split(/\n\s*\n/).find((block) => block.trim().length > 0) ?? ""
  const text = stripInline(paragraph.replace(/\n/g, " "))
  return text.length > 180 ? `${text.slice(0, 177).trimEnd()}…` : text
}

/** Flattens the inline markdown that shows up in titles and lead paragraphs. */
function stripInline(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function basename(fileName: string): string {
  return fileName.replace(/\.md$/, "")
}

function byConfiguredOrder(order: readonly string[] | undefined) {
  const rank = (page: DocPage): number => {
    if (order === undefined) return Number.MAX_SAFE_INTEGER
    const index = order.findIndex((name) => name.toLowerCase() === (page.slug[1] as string))
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }

  return (a: DocPage, b: DocPage): number =>
    rank(a) - rank(b) || (a.slug[1] as string).localeCompare(b.slug[1] as string)
}
