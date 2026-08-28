import { ArrowRight } from "lucide-react"
import type { Metadata } from "next"
import { Card } from "@/components/ui/card"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"
import { getSections } from "@/lib/content"
import { iconFor } from "@/lib/icons"

export const metadata: Metadata = {
  title: "Documentation",
  description: "Every LatticeJS package, guide and architecture decision.",
}

/** The docs index — a map of the whole tree, generated from the content itself. */
export default function DocsIndexPage() {
  const sections = getSections()

  return (
    <div className="flex flex-col gap-16 py-12">
      <header className="flex flex-col gap-3">
        <Eyebrow pulse>Documentation</Eyebrow>
        <h1 className="max-w-2xl text-heading font-normal tracking-[-1.12px] text-ink">
          Everything here is generated from the repository’s own markdown.
        </h1>
        <p className="max-w-2xl text-body text-ink-muted">
          Package references are written against the implementation, not ahead of it — when the
          code changes, these pages change with it.
        </p>
      </header>

      {sections.map((section) => (
        <section key={section.slug} className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Eyebrow>{section.label}</Eyebrow>
            <p className="text-body-sm text-ink-muted">{section.blurb}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {section.pages.map((page, index) => {
              const Icon = iconFor((page.slug[1] as string) ?? section.slug)

              return (
                <Reveal key={page.href} delay={index * 40}>
                  <Card href={page.href} className="h-full">
                    <div className="flex h-full flex-col gap-3">
                      <div className="flex items-center gap-3">
                        <Icon className="size-4 text-signal-orange" />
                        <span className="text-body text-ink">{page.title}</span>
                        <ArrowRight className="ml-auto size-4 shrink-0 text-ink-faint transition-transform duration-150 ease-mechanical group-hover:translate-x-1 group-hover:text-ink" />
                      </div>
                      <p className="line-clamp-3 text-body-sm text-ink-muted">
                        {page.description}
                      </p>
                    </div>
                  </Card>
                </Reveal>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
