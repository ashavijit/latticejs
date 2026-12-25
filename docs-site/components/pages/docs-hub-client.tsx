"use client"

import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DocsAssistantBox } from "@/components/kit/agents"
import {
  FileTreeExplorer,
  MorphingSearchChips,
  type TreeNodeData,
} from "@/components/kit/motion-primitives"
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

const DOC_FOLDERS: readonly TreeNodeData[] = [
  {
    id: "getting-started",
    name: "docs/getting-started/",
    note: "Install & Apps",
    children: [
      { id: "quickstart.md", name: "quickstart.md", note: "Quickstart" },
      { id: "project-structure.md", name: "project-structure.md", note: "Layouts" },
      { id: "examples.md", name: "examples.md", note: "4 Examples & ORMs" },
    ],
  },
  {
    id: "packages",
    name: "docs/packages/",
    note: "6 Core Packages",
    children: [
      { id: "core.md", name: "core.md", note: "Application Graph" },
      { id: "http.md", name: "http.md", note: "Radix + WS" },
      { id: "data.md", name: "data.md", note: "DTOs + Tx" },
      { id: "events.md", name: "events.md", note: "Outbox + Sagas" },
      { id: "cli.md", name: "cli.md", note: "15 Commands" },
      { id: "devtools.md", name: "devtools.md", note: "Doctor + AST" },
    ],
  },
  {
    id: "adapters",
    name: "docs/adapters/",
    note: "8 Official Drivers",
    children: [
      { id: "adapters-readme.md", name: "README.md", note: "Matrix" },
      { id: "http-adapters.md", name: "http-adapters.md", note: "bun · express · fastify" },
      { id: "data-adapters.md", name: "data-adapters.md", note: "postgres · redis" },
      { id: "messaging-adapters.md", name: "messaging-adapters.md", note: "nats · kafka · sqs" },
    ],
  },
  {
    id: "concepts",
    name: "docs/concepts/",
    note: "12 Deep Dives",
    children: [
      { id: "modules-and-di.md", name: "modules-and-di.md", note: "5 Scopes" },
      { id: "application-graph.md", name: "application-graph.md", note: "Graph IR" },
      { id: "tenancy-and-isolation.md", name: "tenancy-and-isolation.md", note: "8 Resolvers" },
      { id: "static-ast-and-aot-boot.md", name: "static-ast-and-aot-boot.md", note: "Static AOT" },
    ],
  },
  {
    id: "guides",
    name: "docs/guides/",
    note: "Engineering",
    children: [
      { id: "FRAMEWORK-GUIDE.md", name: "FRAMEWORK-GUIDE.md", note: "End-to-end" },
      { id: "PERFORMANCE.md", name: "PERFORMANCE.md", note: "CI Budgets" },
      { id: "RELEASE.md", name: "RELEASE.md", note: "Publish & CF" },
    ],
  },
]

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
          Organized from the repository&apos;s own markdown.
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-muted">
          Every package guide, adapter specification, architecture record, and deep-dive concept
          renders straight from{" "}
          <code className="rounded bg-well px-1.5 py-0.5 text-ink">docs/</code> — with interactive
          search, copy-for-agent formatting, and static compilation to edge assets.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <FileTreeExplorer nodes={DOC_FOLDERS} title="Organized docs/ Hierarchy" />
        <DocsAssistantBox />
      </div>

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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-well p-5 font-mono text-xs">
        <span className="text-ink-subtle">
          Looking for interactive UI primitives and green components?
        </span>
        <Link href="/components" className="text-signal-emerald hover:underline">
          Open /components Showcase →
        </Link>
      </div>
    </div>
  )
}
