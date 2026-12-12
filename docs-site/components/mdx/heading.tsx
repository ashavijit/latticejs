"use client"

import { Check, Link2 } from "lucide-react"
import { type ComponentPropsWithoutRef, useState } from "react"

/**
 * A section heading with a copy-link affordance.
 *
 * The anchors already exist and their ids are stable, but there was no way to get one
 * without reading the DOM. The button appears on hover, copies an absolute URL, and stays
 * out of the way otherwise — no permanent `#` hanging off every heading.
 */
export function Heading({
  as: Tag,
  id,
  children,
  ...props
}: ComponentPropsWithoutRef<"h2"> & { as: "h2" | "h3" | "h4" }) {
  const [copied, setCopied] = useState(false)

  const copy = async (): Promise<void> => {
    if (id === undefined) return
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${window.location.pathname}#${id}`,
      )
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard access is the browser's call; the anchor link still works.
    }
  }

  return (
    <Tag {...props} id={id} className="group/heading flex items-center gap-2">
      <a href={`#${id}`} className="no-underline">
        {children}
      </a>

      {id === undefined ? null : (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Link copied" : "Copy link to section"}
          className="opacity-0 transition-opacity duration-150 ease-mechanical focus-visible:opacity-100 group-hover/heading:opacity-100"
        >
          {copied ? (
            <Check className="size-4 text-metric-green" />
          ) : (
            <Link2 className="size-4 text-ink-faint hover:text-ink" />
          )}
        </button>
      )}
    </Tag>
  )
}
