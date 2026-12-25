import type { Metadata } from "next"
import { site } from "@/lib/site"

const OG_IMAGE = {
  url: `${site.url}/og-image.png`,
  width: 1200,
  height: 630,
  alt: "LatticeJS — Modular TypeScript Application Graph Runtime",
} as const

const PUBLISHER_ORG = {
  "@type": "Organization",
  name: site.name,
  url: site.url,
  logo: {
    "@type": "ImageObject",
    url: `${site.url}/icon-512.png`,
    width: 512,
    height: 512,
  },
} as const

const AUTHOR_PERSON = {
  "@type": "Person",
  name: "Avijit Sen",
  url: "https://github.com/ashavijit",
} as const

/** Builds full Next.js page metadata with canonical URL, OpenGraph, and Twitter card. */
export function pageMetadata({
  title,
  description,
  path,
  type = "website",
  publishedTime,
  keywords,
}: {
  readonly title: string
  readonly description: string
  readonly path: string
  readonly type?: "website" | "article"
  readonly publishedTime?: string
  readonly keywords?: readonly string[]
}): Metadata {
  const canonical = path === "/" ? site.url : `${site.url}${path}`
  return {
    title,
    description,
    keywords: keywords ? [...keywords] : undefined,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: site.name,
      type,
      publishedTime,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [OG_IMAGE.url],
    },
  }
}

/** Root @graph schema combining WebSite, Organization, and SoftwareApplication. */
export function buildSiteSchema(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        name: site.name,
        url: site.url,
        description: site.description,
        inLanguage: "en-US",
        potentialAction: {
          "@type": "SearchAction",
          target: `${site.url}/docs?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
      {
        ...PUBLISHER_ORG,
        "@id": `${site.url}/#organization`,
        founder: AUTHOR_PERSON,
        sameAs: [site.repo],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${site.url}/#software`,
        name: site.name,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Node.js 20+, Bun 1+",
        softwareVersion: site.version,
        description: site.description,
        url: site.url,
        codeRepository: site.repo,
        license: "https://opensource.org/licenses/MIT",
        author: AUTHOR_PERSON,
        publisher: PUBLISHER_ORG,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
    ],
  }
}

/** AMP/Rich-Result compatible TechArticle + BreadcrumbList JSON-LD for docs pages. */
export function buildDocSchema({
  title,
  description,
  href,
  sectionLabel,
}: {
  readonly title: string
  readonly description: string
  readonly href: string
  readonly sectionLabel: string
}): Record<string, unknown> {
  const url = `${site.url}${href}`
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: title.slice(0, 110),
        description,
        url,
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        image: { "@type": "ImageObject", url: OG_IMAGE.url, width: 1200, height: 630 },
        datePublished: "2026-12-01T00:00:00Z",
        dateModified: "2026-12-26T00:00:00Z",
        inLanguage: "en-US",
        author: AUTHOR_PERSON,
        publisher: PUBLISHER_ORG,
        proficiencyLevel: "Beginner to Expert",
        isPartOf: { "@type": "WebSite", "@id": `${site.url}/#website` },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: site.url },
          { "@type": "ListItem", position: 2, name: "Docs", item: `${site.url}/docs` },
          { "@type": "ListItem", position: 3, name: sectionLabel, item: url },
        ],
      },
    ],
  }
}

/** AMP/Rich-Result compatible BlogPosting + BreadcrumbList JSON-LD for blog posts. */
export function buildBlogSchema({
  title,
  description,
  href,
  date,
  readingMinutes,
  tags,
}: {
  readonly title: string
  readonly description: string
  readonly href: string
  readonly date: string
  readonly readingMinutes: number
  readonly tags: readonly string[]
}): Record<string, unknown> {
  const url = `${site.url}${href}`
  const isoDate = `${date}T00:00:00Z`
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: title.slice(0, 110),
        description,
        url,
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        image: { "@type": "ImageObject", url: OG_IMAGE.url, width: 1200, height: 630 },
        datePublished: isoDate,
        dateModified: isoDate,
        timeRequired: `PT${readingMinutes}M`,
        keywords: tags.join(", "),
        inLanguage: "en-US",
        author: AUTHOR_PERSON,
        publisher: PUBLISHER_ORG,
        isAccessibleForFree: true,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: site.url },
          { "@type": "ListItem", position: 2, name: "Writing", item: `${site.url}/blogs` },
          { "@type": "ListItem", position: 3, name: title, item: url },
        ],
      },
    ],
  }
}
