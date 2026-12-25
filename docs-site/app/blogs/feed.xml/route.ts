import { getPosts } from "@/lib/blog"
import { site } from "@/lib/site"

export const dynamic = "force-static"

/**
 * Atom feed for the writing.
 *
 * Hand-built rather than pulled from a library: the format is a dozen elements, and a
 * dependency here would ship nothing but string concatenation.
 */
export function GET(): Response {
  const posts = getPosts()
  const updated = posts[0]?.date ?? "1970-01-01"

  const entries = posts
    .map((post) => {
      const url = `${site.url}${post.href}`
      return `  <entry>
    <title>${escapeXml(post.title)}</title>
    <link href="${url}" />
    <id>${url}</id>
    <updated>${post.date}T00:00:00Z</updated>
    <summary>${escapeXml(post.description)}</summary>
${post.tags.map((tag) => `    <category term="${escapeXml(tag)}" />`).join("\n")}
  </entry>`
    })
    .join("\n")

  const body = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(site.name)} — Writing</title>
  <link href="${site.url}/blogs" />
  <link rel="self" href="${site.url}/blogs/feed.xml" />
  <id>${site.url}/blogs</id>
  <updated>${updated}T00:00:00Z</updated>
  <subtitle>${escapeXml(site.tagline)}</subtitle>
${entries}
</feed>`

  return new Response(body, {
    headers: {
      "content-type": "application/atom+xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  })
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}
