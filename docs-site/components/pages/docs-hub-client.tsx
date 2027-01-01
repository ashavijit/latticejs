"use client"

import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { MorphingSearchChips } from "@/components/kit/motion-primitives"
import { Card } from "@/components/ui/card"
import { Eyebrow } from "@/components/ui/mono"
import { iconFor } from "@/lib/icons"

export interface DocsHubSection {
  readonly slug: string
  readonly label: string
  readonly blurb: string
  readonly pages: readonly {
    readonly href: string
    readonly title: string
    readonly description: string
    readonly slug1: string
  }[]
}

export function DocsHubClient({ sections }: { sections: readonly DocsHubSection[] }) {
  const [selectedLabel, setSelectedLabel] = useState("All Sections")
  const chips = ["All Sections", ...sections.map((s) => s.label)]

  const visibleSections = sections.filter(
    (s) => selectedLabel === "All Sections" || s.label === selectedLabel,
  )

  return (
    <div className="flex flex-col gap-12 py-6">
      <header className="flex flex-col gap-3">
        <Eyebrow pulse>
          Documentation Corpus · {sections.reduce((n, s) => n + s.pages.length, 0)} Pages
        </Eyebrow>
        <h1 className="max-w-2xl text-3xl font-medium tracking-tight text-ink sm:text-4xl">
          Organized from the repository&apos;s own{" "}
          <span className="font-pixel text-signal-emerald">markdown</span>.
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-muted">
          Every package guide, adapter specification, architecture record, and deep-dive concept
          renders straight from{" "}
          <code className="rounded bg-well px-1.5 py-0.5 text-ink">docs/</code> — with interactive
          search, copy-for-agent formatting, and static compilation to edge assets.
        </p>
      </header>

      <div className="flex flex-col gap-3">
        <span className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
          Filter by folder
        </span>
        <MorphingSearchChips
          chips={chips}
          selected={selectedLabel}
          onToggle={(chip) => setSelectedLabel(chip)}
        />
      </div>

      {visibleSections.map((section) => (
        <section key={section.slug} className="flex flex-col gap-5 border-t border-line pt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <Eyebrow>{section.label}</Eyebrow>
              <p className="mt-1 text-sm text-ink-muted">{section.blurb}</p>
            </div>
            <span className="font-mono text-xs text-signal-emerald">
              {section.pages.length} docs
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {section.pages.map((page) => {
              const Icon = iconFor(page.slug1 || section.slug)
              return (
                <Card key={page.href} href={page.href} className="h-full">
                  <div className="flex h-full flex-col gap-2.5">
                    <div className="flex items-center gap-2.5">
                      <Icon className="size-4 shrink-0 text-signal-emerald" />
                      <span className="font-mono text-sm font-medium text-ink">{page.title}</span>
                      <ArrowRight className="ml-auto size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-1 group-hover:text-signal-emerald" />
                    </div>
                    <p className="line-clamp-3 text-xs leading-relaxed text-ink-muted">
                      {page.description}
                    </p>
                  </div>
                </Card>
              )
            })}
          </div>
        </section>
      ))}

      <DhBackgroundSurface
        variant="silk"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-signal-emerald/35 p-6 font-mono text-xs"
      >
        <div className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-wider text-signal-emerald">
            Interactive UI Primitives
          </span>
          <span className="text-sm text-ink">
            Looking for buttons, charts, overlays, and procedural rust shader surfaces?
          </span>
        </div>
        <Link
          href="/components"
          className="rounded-lg border border-line-strong bg-raised/85 px-3.5 py-2 font-mono text-xs font-medium text-ink transition-colors hover:border-signal-emerald"
        >
          Open /components Showcase →
        </Link>
      </DhBackgroundSurface>
    </div>
  )
}
