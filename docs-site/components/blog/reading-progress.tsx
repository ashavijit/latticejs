"use client"

import { useEffect, useState } from "react"

/**
 * How far through the article you are.
 *
 * A thirty-section post is daunting without one — the scrollbar alone does not
 * distinguish "long article" from "long page". Measured against the article element
 * rather than the document, so the footer and pager do not count as reading.
 */
export function ReadingProgress({ targetId }: { targetId: string }) {
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    const update = (): void => {
      const article = document.getElementById(targetId)
      if (article === null) return

      const start = article.offsetTop
      const distance = article.offsetHeight - window.innerHeight
      if (distance <= 0) {
        setProgress(1)
        return
      }

      const scrolled = (window.scrollY - start) / distance
      setProgress(Math.min(1, Math.max(0, scrolled)))
    }

    update()
    window.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      window.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [targetId])

  return (
    <div
      aria-hidden
      className="fixed inset-x-0 top-16 z-40 h-px bg-transparent"
      // Sits directly under the sticky header, so it reads as part of the chrome.
    >
      <div
        className="h-px origin-left bg-signal-orange transition-transform duration-75 ease-linear"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  )
}
