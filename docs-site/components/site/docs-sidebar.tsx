"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Eyebrow } from "@/components/ui/mono"
import { cn } from "@/lib/utils"

export interface SidebarSection {
  readonly slug: string
  readonly label: string
  readonly pages: readonly { href: string; title: string }[]
}

/**
 * Documentation navigation, driven entirely by the content tree.
 *
 * The server passes a plain, already-serializable projection of `getSections()`; this
 * component only decides what is active, which is why adding a markdown file to `docs/`
 * needs no change here.
 */
export function DocsSidebar({ sections }: { sections: readonly SidebarSection[] }) {
  const pathname = usePathname()

  return (
    <nav aria-label="Documentation" className="flex flex-col gap-8">
      {sections.map((section) => (
        <div key={section.slug} className="flex flex-col gap-3">
          <Eyebrow>{section.label}</Eyebrow>

          <ul className="flex flex-col">
            {section.pages.map((page) => {
              const active = pathname === page.href

              return (
                <li key={page.href}>
                  <Link
                    href={page.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "-ml-px block border-l py-[6px] pl-4 text-body-sm",
                      active
                        ? "border-signal-orange text-ink"
                        : "border-line text-ink-muted hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {page.title}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}
