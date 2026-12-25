import type { MetadataRoute } from "next"
import { getPosts, getTags } from "@/lib/blog"
import { getAllPages } from "@/lib/content"
import { site } from "@/lib/site"

export const dynamic = "force-static"

/**
 * Every route, derived from the same content tree that generates them.
 *
 * Nothing is listed by hand, so a new markdown file appears in the sitemap for the same
 * reason it appears in the sidebar: it exists.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const posts = getPosts()

  return [
    { url: site.url, changeFrequency: "weekly", priority: 1 },
    { url: `${site.url}/docs`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${site.url}/why-latticejs`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${site.url}/architecture`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${site.url}/benchmarks`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${site.url}/examples`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${site.url}/status`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${site.url}/components`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${site.url}/blogs`, changeFrequency: "weekly", priority: 0.9 },

    ...getAllPages().map((page) => ({
      url: `${site.url}${page.href}`,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),

    ...posts.map((post) => ({
      url: `${site.url}${post.href}`,
      lastModified: new Date(`${post.date}T00:00:00Z`),
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),

    ...getTags().map((entry) => ({
      url: `${site.url}/blogs/tags/${entry.tag}`,
      changeFrequency: "monthly" as const,
      priority: 0.4,
    })),
  ]
}
