"use client"

import { Menu, Search, X } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo, useState } from "react"
import { cn } from "@/lib/utils"

export interface SidebarSection {
  readonly slug: string
  readonly label: string
  readonly pages: readonly { href: string; title: string }[]
}

/** Searchable categorized sidebar modeled directly on aether-docs's DocsPage navigation. */
export function DocsSidebar({ sections }: { sections: readonly SidebarSection[] }) {
  const pathname = usePathname()
  const [filter, setFilter] = useState("")
  const [mobileOpen, setMobileOpen] = useState(false)

  const filteredSections = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return sections
    return sections
      .map((sec) => ({
        ...sec,
        pages: sec.pages.filter(
          (page) => page.title.toLowerCase().includes(q) || sec.label.toLowerCase().includes(q),
        ),
      }))
      .filter((sec) => sec.pages.length > 0)
  }, [sections, filter])

  const navBody = (
    <div className="flex flex-col gap-5">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter docs..."
          aria-label="Filter documentation pages"
          className="w-full rounded-lg border border-line bg-well py-2 pr-3 pl-8 font-mono text-xs text-ink outline-none placeholder:text-ink-faint focus:border-signal-emerald"
        />
      </div>

      <nav aria-label="Documentation navigation" className="flex flex-col gap-6">
        {filteredSections.length === 0 ? (
          <p className="font-mono text-xs text-ink-muted">No docs match &ldquo;{filter}&rdquo;.</p>
        ) : (
          filteredSections.map((section) => (
            <div key={section.slug} className="flex flex-col gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                {section.label}
              </span>
              <ul className="flex flex-col border-l border-line">
                {section.pages.map((page) => {
                  const active = pathname === page.href
                  return (
                    <li key={page.href}>
                      <Link
                        href={page.href}
                        onClick={() => setMobileOpen(false)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "-ml-px block border-l-2 py-1.5 pl-3.5 text-xs transition-colors",
                          active
                            ? "border-signal-emerald font-medium text-signal-emerald"
                            : "border-transparent text-ink-muted hover:border-line-strong hover:text-ink",
                        )}
                      >
                        {page.title}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))
        )}
      </nav>
    </div>
  )

  return (
    <>
      <div className="mb-6 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          className="flex w-full items-center justify-between rounded-xl border border-line bg-well px-4 py-2.5 font-mono text-xs text-ink"
        >
          <span className="inline-flex items-center gap-2">
            {mobileOpen ? (
              <X className="size-4 text-signal-emerald" />
            ) : (
              <Menu className="size-4 text-signal-emerald" />
            )}
            <span>Browse all doc pages</span>
          </span>
          <span className="text-ink-muted">{mobileOpen ? "Close" : "Expand"}</span>
        </button>
        {mobileOpen ? (
          <div className="mt-3 rounded-xl border border-line bg-well p-4">{navBody}</div>
        ) : null}
      </div>

      <div className="hidden lg:block">{navBody}</div>
    </>
  )
}
