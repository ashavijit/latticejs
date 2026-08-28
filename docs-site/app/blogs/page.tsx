import { ArrowRight, Clock } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { Card } from "@/components/ui/card"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"
import { getPosts } from "@/lib/blog"

export const metadata: Metadata = {
  title: "Writing",
  description:
    "Long-form walkthroughs: building an HTTP server, taking it to production, and shipping real streaming and financial systems on LatticeJS.",
}

/** The blog index, grouped by series so a four-part walkthrough reads in order. */
export default function BlogsPage() {
  const posts = getPosts()
  const series = new Map<string, typeof posts>()

  for (const post of posts) {
    const key = post.series ?? "Standalone"
    series.set(key, [...(series.get(key) ?? []), post])
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 py-16">
      <header className="flex max-w-2xl flex-col gap-4 pb-14">
        <Eyebrow pulse>Writing</Eyebrow>
        <h1 className="text-heading font-normal tracking-[-1.12px] text-ink sm:text-heading-lg">
          Building real systems, one decision at a time.
        </h1>
        <p className="text-body text-ink-muted">
          Each of these is a complete walkthrough rather than a snippet tour: the whole path
          from an empty directory to something you would be willing to put in front of
          customers, including the parts that are usually left out.
        </p>
      </header>

      <div className="flex flex-col gap-16">
        {[...series.entries()].map(([name, entries]) => (
          <section key={name} className="flex flex-col gap-6">
            <Eyebrow>{name}</Eyebrow>

            <div className="grid gap-6 md:grid-cols-2">
              {[...entries]
                .sort((a, b) => (a.part ?? 0) - (b.part ?? 0))
                .map((post, index) => (
                  <Reveal key={post.slug} delay={index * 60} className="h-full">
                    <Card href={post.href} variant="wash" className="h-full">
                      <article className="flex h-full flex-col gap-4">
                        <div className="flex items-center gap-3">
                          {post.part !== undefined ? (
                            <span className="font-mono text-caption uppercase tracking-[-0.24px] text-signal-orange">
                              Part {post.part}
                            </span>
                          ) : null}
                          <span className="flex items-center gap-[6px] font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
                            <Clock className="size-3" />
                            {post.readingMinutes} min
                          </span>
                        </div>

                        <h2 className="text-body text-ink">{post.title}</h2>
                        <p className="text-body-sm text-ink-muted">{post.description}</p>

                        <div className="mt-auto flex items-center gap-2 pt-2">
                          {post.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[3px] border border-line px-2 py-px font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint"
                            >
                              {tag}
                            </span>
                          ))}
                          <ArrowRight className="ml-auto size-4 text-ink-faint transition-transform duration-150 ease-mechanical group-hover:translate-x-1 group-hover:text-ink" />
                        </div>
                      </article>
                    </Card>
                  </Reveal>
                ))}
            </div>
          </section>
        ))}
      </div>

      <p className="pt-16 text-body-sm text-ink-muted">
        Looking for reference material instead?{" "}
        <Link href="/docs" className="text-ink underline decoration-line-strong underline-offset-4">
          The documentation
        </Link>{" "}
        covers every package in depth.
      </p>
    </div>
  )
}
