import { ArrowRight, BookOpen, Clock, Hash, Layers } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { ReadingPath } from "@/components/blog/reading-path"
import { Card } from "@/components/ui/card"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"
import { type BlogPost, getPosts } from "@/lib/blog"

export const metadata: Metadata = {
  title: "Writing",
  description:
    "Long-form walkthroughs: building an HTTP server, taking it to production, and shipping real streaming and financial systems on LatticeJS.",
}

export default function BlogsPage() {
  const posts = getPosts()

  const series = new Map<string, BlogPost[]>()
  const standalone: BlogPost[] = []

  for (const post of posts) {
    if (post.series === undefined) {
      standalone.push(post)
      continue
    }
    series.set(post.series, [...(series.get(post.series) ?? []), post])
  }

  const totals = posts.reduce(
    (accumulator, post) => ({
      minutes: accumulator.minutes + post.readingMinutes,
      sections: accumulator.sections + post.sectionCount,
    }),
    { minutes: 0, sections: 0 },
  )

  const stats = [
    { icon: BookOpen, value: String(posts.length), label: "posts" },
    { icon: Hash, value: String(totals.sections), label: "sections" },
    { icon: Clock, value: `${totals.minutes}`, label: "minutes end to end" },
    { icon: Layers, value: String(series.size), label: "series" },
  ]

  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 py-16">
      <header className="flex max-w-3xl flex-col gap-5">
        <Eyebrow pulse>Writing</Eyebrow>

        <h1 className="text-heading font-normal tracking-[-1.12px] text-ink sm:text-heading-lg sm:tracking-[-1.1px]">
          Complete walkthroughs, including the parts usually left out.
        </h1>

        <p className="text-body text-ink-muted">
          Most tutorials stop where the interesting decisions start. These go from an empty
          directory to systems you would put in front of customers — and spend most of their
          length on what breaks, what each layer actually buys you, and which trade-offs you
          are making whether or not you notice.
        </p>
      </header>

      {/* Measured facts about the writing itself, in the instrument voice. */}
      <Reveal delay={60}>
        <dl className="mt-12 grid grid-cols-2 divide-line border-y border-line sm:grid-cols-4 sm:divide-x">
          {stats.map((stat) => (
            <div key={stat.label} className="flex flex-col gap-2 p-5">
              <dt className="flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
                <stat.icon className="size-3" />
                {stat.label}
              </dt>
              <dd className="text-heading font-normal tracking-[-1.12px] text-ink">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </Reveal>

      {[...series.entries()].map(([name, entries]) => (
        <section key={name} className="mt-20 flex flex-col gap-2">
          <div className="flex flex-col gap-3 pb-4">
            <Eyebrow>{name}</Eyebrow>
            <p className="max-w-2xl text-body-sm text-ink-muted">
              Four parts that build on each other: a working service, then a survivable one,
              then the same discipline applied to two domains that fail in opposite ways —
              one that must absorb a spike, one that must never lose a cent.
            </p>
          </div>

          <ReadingPath posts={[...entries].sort((a, b) => (a.part ?? 0) - (b.part ?? 0))} />
        </section>
      ))}

      {standalone.length > 0 ? (
        <section className="mt-20 flex flex-col gap-6">
          <Eyebrow>Standalone</Eyebrow>

          <div className="grid gap-6 md:grid-cols-2">
            {standalone.map((post, index) => (
              <Reveal key={post.slug} delay={index * 60} className="h-full">
                <Card href={post.href} variant="wash" className="h-full">
                  <article className="flex h-full flex-col gap-3">
                    <span className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
                      {post.dateLabel} · {post.readingMinutes} min
                    </span>
                    <h2 className="text-body text-ink">{post.title}</h2>
                    <p className="text-body-sm text-ink-muted">{post.description}</p>
                  </article>
                </Card>
              </Reveal>
            ))}
          </div>
        </section>
      ) : null}

      <Reveal delay={80}>
        <div className="mt-20 flex flex-col gap-4 rounded-[10px] border border-line p-8 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2">
            <p className="text-body text-ink">Prefer reference material?</p>
            <p className="max-w-lg text-body-sm text-ink-muted">
              The documentation covers every package against the implementation, plus a
              glossary of every term and the reasoning behind each load-bearing algorithm.
            </p>
          </div>

          <Link
            href="/docs"
            className="flex shrink-0 items-center gap-2 rounded-[3px] border border-line-strong px-4 py-[10px] text-body-sm text-ink hover:border-ink"
          >
            Read the docs
            <ArrowRight className="size-4" />
          </Link>
        </div>
      </Reveal>
    </div>
  )
}
