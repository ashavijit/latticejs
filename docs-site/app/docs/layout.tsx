import type { ReactNode } from "react"
import { DocsSidebar } from "@/components/site/docs-sidebar"
import { getSections } from "@/lib/content"

/** Ruled 3-column documentation layout modeled on aether-docs. */
export default function DocsLayout({ children }: { children: ReactNode }) {
  const sections = getSections().map((section) => ({
    slug: section.slug,
    label: section.label,
    pages: section.pages.map((page) => ({ href: page.href, title: page.title })),
  }))

  return (
    <div className="dh-ruled-inner py-10">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <aside className="lg:col-span-3 lg:border-r lg:border-line lg:pr-6">
          <div className="dh-scroll-hover pr-2 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
            <DocsSidebar sections={sections} />
          </div>
        </aside>

        <div className="min-w-0 lg:col-span-9">{children}</div>
      </div>
    </div>
  )
}
