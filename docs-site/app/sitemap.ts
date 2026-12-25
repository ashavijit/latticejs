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
  const buildDate = new Date()

  return [
    { url: site.url, lastModified: buildDate, changeFrequency: "weekly", priority: 1 },
    { url: `${site.url}/docs`, lastModified: buildDate, changeFrequency: "weekly", priority: 0.9 },
    {
      url: `${site.url}/why-latticejs`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${site.url}/architecture`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${site.url}/benchmarks`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${site.url}/examples`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${site.url}/status`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${site.url}/components`,
      lastModified: buildDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    { url: `${site.url}/blogs`, lastModified: buildDate, changeFrequency: "weekly", priority: 0.9 },

    ...getAllPages().map((page) => ({
      url: `${site.url}${page.href}`,
      lastModified: buildDate,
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
      lastModified: buildDate,
      changeFrequency: "monthly" as const,
      priority: 0.4,
    })),
  ]
}
