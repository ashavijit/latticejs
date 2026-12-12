import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { slugify } from "@/lib/content"

/**
 * Blog posts.
 *
 * Site-owned content, so it lives in `docs-site/content/blog` rather than in the
 * repository's `docs/` tree — these are narratives about using the framework, not
 * reference material the framework ships. Everything else is shared with the docs: the
 * same MDX pipeline renders them, the same heading extractor builds their outlines, and
 * the same prose layer styles them.
 */

const BLOG_ROOT = join(process.cwd(), "content", "blog")

export interface BlogPost {
  readonly slug: string
  readonly href: string
  readonly title: string
  readonly description: string
  /** ISO date; posts sort newest first. */
  readonly date: string
  readonly tags: readonly string[]
  /** Position in the series, when the post belongs to one. */
  readonly series?: string
  readonly part?: number
  /** Body with the metadata header and leading H1 removed. */
  readonly body: string
  readonly readingMinutes: number
  /** Number of top-level sections — these posts are long, and that is the point. */
  readonly sectionCount: number
  /** A few section titles, used as a "what's inside" preview on the index. */
  readonly topics: readonly string[]
  /** Pre-formatted for display, so no date library reaches the client. */
  readonly dateLabel: string
}

let cache: readonly BlogPost[] | undefined

/** Every post, newest first (ties broken by series order). */
export function getPosts(): readonly BlogPost[] {
  if (cache !== undefined) return cache

  cache = readdirSync(BLOG_ROOT)
    .filter((name) => name.endsWith(".md"))
    .map((name) => toPost(name))
    .sort((a, b) => b.date.localeCompare(a.date) || (a.part ?? 0) - (b.part ?? 0))

  return cache
}

export function findPost(slug: string): BlogPost | undefined {
  return getPosts().find((post) => post.slug === slug)
}

/**
 * Previous and next post for the footer pager.
 *
 * Series order wins where a series exists, because parts are meant to be read in
 * sequence. Outside it — and at either end of one — the whole corpus is the fallback, so
 * the last part of a series is a door rather than a dead end.
 */
export function getNeighbours(post: BlogPost): {
  previous: BlogPost | undefined
  next: BlogPost | undefined
  inSeries: boolean
} {
  if (post.series !== undefined) {
    const series = getPosts()
      .filter((entry) => entry.series === post.series)
      .sort((a, b) => (a.part ?? 0) - (b.part ?? 0))

    const index = series.findIndex((entry) => entry.slug === post.slug)
    const previous = series[index - 1]
    const next = series[index + 1]

    if (previous !== undefined || next !== undefined) {
      return { previous, next, inSeries: true }
    }
  }

  const all = getPosts()
  const index = all.findIndex((entry) => entry.slug === post.slug)
  return { previous: all[index - 1], next: all[index + 1], inSeries: false }
}

/** Every tag that appears on at least one post, with its post count. */
export function getTags(): readonly { tag: string; count: number }[] {
  const counts = new Map<string, number>()

  for (const post of getPosts()) {
    for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }

  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export function getPostsByTag(tag: string): readonly BlogPost[] {
  return getPosts().filter((post) => post.tags.includes(tag))
}

/** Posts and their sections, in the shape the command palette consumes. */
export function getBlogSearchIndex(): readonly {
  title: string
  href: string
  section: string
  page?: string
  kind: "page" | "heading"
}[] {
  return getPosts().flatMap((post) => [
    { title: post.title, href: post.href, section: "Writing", kind: "page" as const },
    ...[...post.body.matchAll(/^##\s+(.+)$/gm)].map((match) => {
      const full = (match[1] as string).trim()
      return {
        // The anchor comes from the whole heading, numbering included, because that is
        // what rehype-slug sees; only the label drops the number.
        title: full.replace(/^\d+\.\s*/, ""),
        href: `${post.href}#${slugify(full)}`,
        section: "Writing",
        page: post.title,
        kind: "heading" as const,
      }
    }),
  ])
}

/**
 * Parses the small key/value header each post opens with.
 *
 * A three-line header beats a YAML dependency for four keys, and keeping the format
 * trivial means a post is still readable as plain markdown.
 */
function toPost(fileName: string): BlogPost {
  const raw = readFileSync(join(BLOG_ROOT, fileName), "utf8")
  const slug = fileName.replace(/\.md$/, "")

  const match = /^---\n([\s\S]*?)\n---\n/.exec(raw)
  const header = match === null ? {} : parseHeader(match[1] as string)
  const withoutHeader = match === null ? raw : raw.slice(match[0].length)
  const body = withoutHeader.replace(/^#\s+.+\r?\n/m, "").trim()

  const words = body.split(/\s+/).length
  const sections = [...body.matchAll(/^##\s+(?:\d+\.\s*)?(.+)$/gm)].map((match) =>
    (match[1] as string).trim(),
  )
  const date = header["date"] ?? "1970-01-01"

  return {
    slug,
    href: `/blogs/${slug}`,
    title: header["title"] ?? slug,
    description: header["description"] ?? "",
    date: header["date"] ?? "1970-01-01",
    tags: (header["tags"] ?? "")
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    ...(header["series"] === undefined ? {} : { series: header["series"] }),
    ...(header["part"] === undefined ? {} : { part: Number(header["part"]) }),
    body,
    readingMinutes: Math.max(1, Math.round(words / 220)),
    sectionCount: sections.length,
    topics: sections.slice(2, 8),
    dateLabel: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
  }
}

function parseHeader(block: string): Record<string, string> {
  const entries: Record<string, string> = {}

  for (const line of block.split("\n")) {
    const separator = line.indexOf(":")
    if (separator === -1) continue
    const key = line.slice(0, separator).trim()
    const value = line
      .slice(separator + 1)
      .trim()
      .replace(/^["']|["']$/g, "")
    if (key.length > 0) entries[key] = value
  }

  return entries
}
