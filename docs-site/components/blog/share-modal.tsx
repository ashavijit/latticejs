"use client"

import { Check, Copy, ExternalLink, Mail, Share2, X } from "lucide-react"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

interface ShareModalProps {
  title: string
  url: string
  description: string
}

/** Interactive Share button + accessible modal for blog & article detail pages. */
export function BlogShareButtonAndModal({ title, url, description }: ShareModalProps) {
  const [open, setOpen] = useState(false)
  const [copiedMode, setCopiedMode] = useState<"url" | "markdown" | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  const copyText = (text: string, mode: "url" | "markdown") => {
    void navigator.clipboard.writeText(text)
    setCopiedMode(mode)
    window.setTimeout(() => setCopiedMode(null), 1800)
  }

  const encodedUrl = encodeURIComponent(url)
  const encodedTitle = encodeURIComponent(`${title} — LatticeJS`)

  const channels = [
    {
      name: "Post on X / Twitter",
      href: `https://twitter.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`,
    },
    {
      name: "Share on LinkedIn",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    },
    {
      name: "Submit to Hacker News",
      href: `https://news.ycombinator.com/submitlink?u=${encodedUrl}&t=${encodedTitle}`,
    },
    {
      name: "Send via Email",
      href: `mailto:?subject=${encodedTitle}&body=${encodeURIComponent(`${description}\n\n${url}`)}`,
    },
  ]

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-lg border border-signal-emerald/40 bg-signal-emerald/12 px-3.5 py-1.5 font-mono text-xs font-medium text-signal-emerald transition-colors hover:bg-signal-emerald/20"
      >
        <Share2 className="size-3.5" />
        <span>Share post</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share article"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-line-strong bg-raised p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                  Share Writing
                </span>
                <h3 className="mt-1 text-base font-medium text-ink">{title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close share modal"
                className="rounded-lg p-1 text-ink-muted hover:bg-well hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-5 flex flex-col gap-3">
              <div className="flex items-center gap-2 rounded-xl border border-line bg-well px-3 py-2 font-mono text-xs">
                <input
                  type="text"
                  readOnly
                  value={url}
                  aria-label="Article URL"
                  className="w-full bg-transparent text-ink-subtle outline-none"
                />
                <button
                  type="button"
                  onClick={() => copyText(url, "url")}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-signal-emerald px-2.5 py-1 text-[11px] font-medium text-dh-on-accent"
                >
                  {copiedMode === "url" ? (
                    <>
                      <Check className="size-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => copyText(`[${title}](${url}) — ${description}`, "markdown")}
                className={cn(
                  "flex items-center justify-between rounded-xl border border-line bg-well px-3.5 py-2.5 font-mono text-xs transition-colors hover:border-signal-emerald",
                  copiedMode === "markdown"
                    ? "border-signal-emerald text-signal-emerald"
                    : "text-ink-subtle",
                )}
              >
                <span>
                  {copiedMode === "markdown"
                    ? "Copied Markdown link"
                    : "Copy as Markdown reference"}
                </span>
                <Copy className="size-3.5" />
              </button>

              <div className="grid grid-cols-2 gap-2 pt-1">
                {channels.map((ch) => (
                  <a
                    key={ch.name}
                    href={ch.href}
                    target={ch.href.startsWith("mailto:") ? undefined : "_blank"}
                    rel={ch.href.startsWith("mailto:") ? undefined : "noreferrer noopener"}
                    className="inline-flex items-center justify-between gap-2 rounded-xl border border-line bg-well px-3 py-2.5 font-mono text-xs text-ink-subtle transition-colors hover:border-signal-emerald hover:text-ink"
                  >
                    <span className="truncate">{ch.name}</span>
                    {ch.href.startsWith("mailto:") ? (
                      <Mail className="size-3.5 shrink-0 text-signal-emerald" />
                    ) : (
                      <ExternalLink className="size-3.5 shrink-0 text-signal-emerald" />
                    )}
                  </a>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
