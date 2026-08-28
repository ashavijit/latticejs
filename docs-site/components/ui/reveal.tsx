"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

/**
 * The site's only entrance animation.
 *
 * An 8px rise over 500ms on the mechanical easing curve, fired once when the element
 * first enters the viewport. Everything that animates on scroll goes through this
 * component, which keeps the motion vocabulary to exactly one gesture — and it degrades
 * to "already visible" when the observer is unavailable or motion is reduced.
 */
export function Reveal({
  children,
  delay = 0,
  className,
  as: Tag = "div",
}: {
  children: ReactNode
  /** Milliseconds; stagger siblings in small steps, never more than ~120ms apart. */
  delay?: number
  className?: string
  as?: "div" | "section" | "li" | "span"
}) {
  const ref = useRef<HTMLElement | null>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (node === null || typeof IntersectionObserver === "undefined") {
      setShown(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          setShown(true)
          observer.disconnect()
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.05 },
    )

    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <Tag
      ref={ref as never}
      data-reveal=""
      style={{ transitionDelay: `${delay}ms` }}
      className={cn(
        "transition-[opacity,transform] duration-500 ease-mechanical motion-reduce:transition-none",
        shown ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2",
        className,
      )}
    >
      {children}
    </Tag>
  )
}
