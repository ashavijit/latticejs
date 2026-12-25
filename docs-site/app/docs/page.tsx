import type { Metadata } from "next"
import { DocsHubClient } from "@/components/pages/docs-hub-client"
import { getSections } from "@/lib/content"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Documentation",
  description:
    "LatticeJS documentation: getting started, core packages, adapters, deep-dive concepts, guides, ADRs, and live status.",
  path: "/docs",
})

export default function DocsIndexPage() {
  const sections = getSections().map((section) => ({
    slug: section.slug,
    label: section.label,
    blurb: section.blurb,
    pages: section.pages.map((page) => ({
      href: page.href,
      title: page.title,
      description: page.description,
      slug1: (page.slug[1] as string) ?? section.slug,
    })),
  }))

  return <DocsHubClient sections={sections} />
}
