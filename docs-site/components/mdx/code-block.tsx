"use client"

import { Check, Copy } from "lucide-react"
import { type ComponentPropsWithoutRef, useRef, useState } from "react"

/**
 * Fenced code, with copy.
 *
 * The text is read off the rendered DOM rather than threaded through props, so the
 * highlighted markup produced by the MDX pipeline stays untouched and this component
 * works for every language without knowing anything about it.
 */
export function CodeBlock(props: ComponentPropsWithoutRef<"pre">) {
  const ref = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)

  const copy = async (): Promise<void> => {
    const text = ref.current?.textContent ?? ""
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard permissions are the browser's call; failing silently beats an alert.
    }
  }

  return (
    <div className="group relative">
      <pre {...props} ref={ref} />

      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy code"}
        className="absolute right-3 top-3 flex size-8 items-center justify-center rounded-[3px] border border-line bg-canvas text-ink-muted opacity-0 hover:border-line-strong hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
      >
        {copied ? <Check className="size-3.5 text-metric-green" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}
