"use client"

import { useEffect, useState } from "react"
import { Eyebrow } from "@/components/ui/mono"
import type { Heading } from "@/lib/content"
import { cn } from "@/lib/utils"

/**
 * On-page outline with scrollspy.
 *
 * Tracks the heading nearest the top of the viewport rather than the first intersecting
 * one, so the highlight matches what a reader is actually looking at while scrolling up.
 */
export function Toc({ headings }: { headings: readonly Heading[] }) {
  const [activeId, setActiveId] = useState<string | undefined>(headings[0]?.id)

  useEffect(() => {
    if (headings.length === 0) return

    const onScroll = (): void => {
      let current: string | undefined
      for (const heading of headings) {
        const element = document.getElementById(heading.id)
        if (element === null) continue
        if (element.getBoundingClientRect().top - 120 <= 0) current = heading.id
      }
      setActiveId(current ?? headings[0]?.id)
    }

    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [headings])

  if (headings.length === 0) return null

  return (
    <div className="flex flex-col gap-3">
      <Eyebrow>On this page</Eyebrow>

      <ul className="flex flex-col">
        {headings.map((heading) => {
          const active = heading.id === activeId

          return (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                className={cn(
                  "block border-l py-[5px] text-body-sm",
                  heading.depth === 3 ? "pl-7" : "pl-4",
                  active
                    ? "border-signal-orange text-ink"
                    : "border-line text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                {heading.text}
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
