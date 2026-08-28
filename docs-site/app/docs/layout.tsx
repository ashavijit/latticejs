import type { ReactNode } from "react"
import { DocsSidebar } from "@/components/site/docs-sidebar"
import { getSections } from "@/lib/content"

/**
 * The documentation shell: a sticky sidebar built from the content tree, and the page.
 *
 * Documentation runs wider than the marketing pages (1440px against 1200px) and pushes the
 * sidebar out to the edge, because reference material with tables and code needs the
 * horizontal room more than the landing page does.
 *
 * Only the navigable projection of each page crosses into the client component — titles
 * and hrefs, never the markdown source.
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  const sections = getSections().map((section) => ({
    slug: section.slug,
    label: section.label,
    pages: section.pages.map((page) => ({ href: page.href, title: page.title })),
  }))

  return (
    <div className="mx-auto flex w-full max-w-[1440px] gap-12 px-6 lg:gap-16 xl:px-10">
      <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-60 shrink-0 overflow-y-auto py-16 pr-2 lg:block">
        <DocsSidebar sections={sections} />
      </aside>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
