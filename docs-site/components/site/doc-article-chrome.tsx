"use client"

import { Check, ChevronDown, Copy, Sparkles } from "lucide-react"
import { useState } from "react"
import { BlogShareButtonAndModal } from "@/components/blog/share-modal"
import { DhBreadcrumbs } from "@/components/dh/controls"
import { KitFeedbackWidget, KitUpvoteButton } from "@/components/kit/motion-primitives"
import { site } from "@/lib/site"

type AgentTarget = "claude" | "codex" | "agy" | "markdown"

const AGENT_OPTIONS: readonly { id: AgentTarget; label: string; hint: string }[] = [
  { id: "claude", label: "Copy for Claude", hint: "XML-wrapped doc context for Claude Code" },
  { id: "codex", label: "Copy for Codex", hint: "TypeScript rules & context for Codex" },
  { id: "agy", label: "Copy for AGY", hint: "Frontmatter specification block for Antigravity" },
  { id: "markdown", label: "Copy Markdown", hint: "Raw repository markdown source" },
]

function buildPayload(
  title: string,
  sectionLabel: string,
  href: string,
  source: string,
  target: AgentTarget,
): string {
  if (target === "claude") {
    return [
      `<latticejs_doc section="${sectionLabel}" href="${href}" version="${site.version}">`,
      source.trim(),
      `</latticejs_doc>`,
      "",
      "Follow LatticeJS rules strictly: TypeScript strict mode, Stage-3 decorators (experimentalDecorators: false), zero third-party core runtime dependencies, explicit module exports.",
    ].join("\n")
  }
  if (target === "codex") {
    return [
      `# LatticeJS Reference Context (${title} · ${sectionLabel})`,
      `# Rules: TypeScript 5.5+, no \`any\` in src/, core never imports http/data/events, use createTestApp() in tests.`,
      "",
      source.trim(),
    ].join("\n")
  }
  if (target === "agy") {
    return [
      "---",
      `framework: LatticeJS`,
      `version: ${site.version}`,
      `doc: ${href}`,
      `section: ${sectionLabel}`,
      "---",
      "",
      source.trim(),
    ].join("\n")
  }
  return source.trim()
}

/** Article header with breadcrumbs + aether-docs Copy for Claude/Codex/AGY dropdown. */
export function DocArticleHeader({
  title,
  sectionLabel,
  href,
  source,
  headings,
}: {
  title: string
  sectionLabel: string
  href: string
  source: string
  headings: readonly { id: string; text: string; depth: 2 | 3 }[]
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [tocOpen, setTocOpen] = useState(false)
  const [copiedTarget, setCopiedTarget] = useState<AgentTarget | null>(null)

  const handleCopy = (target: AgentTarget) => {
    void navigator.clipboard.writeText(buildPayload(title, sectionLabel, href, source, target))
    setCopiedTarget(target)
    setMenuOpen(false)
    window.setTimeout(() => setCopiedTarget(null), 2000)
  }

  return (
    <div className="mb-8 flex flex-col gap-5 border-b border-line pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DhBreadcrumbs
          items={[{ label: "Docs", href: "/docs" }, { label: sectionLabel }, { label: title }]}
        />

        <div className="relative">
          <div className="inline-flex overflow-hidden rounded-lg border border-line-strong bg-well">
            <button
              type="button"
              onClick={() => handleCopy("claude")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs text-ink hover:bg-raised"
            >
              {copiedTarget ? (
                <>
                  <Check className="size-3.5 text-signal-emerald" />
                  <span className="text-signal-emerald">Copied for {copiedTarget}</span>
                </>
              ) : (
                <>
                  <Copy className="size-3 text-signal-emerald" />
                  <span>Copy for Claude · Codex · AGY</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Choose AI copy format"
              className="border-l border-line px-2 text-ink-muted hover:bg-raised hover:text-ink"
            >
              <ChevronDown className="size-3.5" />
            </button>
          </div>

          {menuOpen ? (
            <div className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl">
              {AGENT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleCopy(opt.id)}
                  className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-well"
                >
                  <Sparkles className="mt-0.5 size-3.5 shrink-0 text-signal-emerald" />
                  <div>
                    <p className="font-mono text-xs font-medium text-ink">{opt.label}</p>
                    <p className="text-[11px] text-ink-muted">{opt.hint}</p>
                  </div>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <h1 className="text-3xl font-medium tracking-tight text-ink sm:text-4xl">{title}</h1>

      {headings.length > 0 ? (
        <div className="rounded-xl border border-line bg-well xl:hidden">
          <button
            type="button"
            onClick={() => setTocOpen((o) => !o)}
            className="flex w-full items-center justify-between px-4 py-2.5 font-mono text-xs text-ink-subtle"
          >
            <span>On this page ({headings.length})</span>
            <ChevronDown className={tocOpen ? "size-3.5 rotate-180" : "size-3.5"} />
          </button>
          {tocOpen ? (
            <ul className="space-y-1.5 border-t border-line px-4 py-3">
              {headings.map((h) => (
                <li key={h.id} className={h.depth === 3 ? "pl-3" : ""}>
                  <a
                    href={`#${h.id}`}
                    onClick={() => setTocOpen(false)}
                    className="block py-0.5 text-xs text-ink-muted hover:text-signal-emerald"
                  >
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function DocArticleFooterBar({
  url,
  title = "LatticeJS",
  description = "Application Graph Runtime Documentation",
}: {
  url: string
  title?: string
  description?: string
}) {
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
      <KitFeedbackWidget />
      <div className="flex items-center gap-2">
        <KitUpvoteButton initial={28} />
        <BlogShareButtonAndModal title={title} description={description} url={url} />
      </div>
    </div>
  )
}
