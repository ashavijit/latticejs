import { ArrowRight, BookOpen, Clock, Hash, Layers } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { ReadingPath } from "@/components/blog/reading-path"
import { DhBackgroundSurface } from "@/components/dh/backgrounds"
import { DhCtaBanner } from "@/components/dh/blocks"
import { DhBadge } from "@/components/dh/primitives"
import { Card } from "@/components/ui/card"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"
import { type BlogPost, getPosts, getTags } from "@/lib/blog"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Writing & Engineering Blog",
  description:
    "Long-form architectural walkthroughs: Application Graph IR, static AOT builds, productionizing HTTP services, and distributed event systems on LatticeJS.",
  path: "/blogs",
})

export default function BlogsPage() {
  const posts = getPosts()
  const tags = getTags()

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
    { icon: Clock, value: `${totals.minutes}m`, label: "total reading time" },
    { icon: Layers, value: String(series.size), label: "multi-part series" },
  ]

  return (
    <>
      <section className="dh-ruled-band">
        <div className="dh-ruled-inner flex flex-col gap-12 py-14 sm:py-16">
          <header className="flex max-w-3xl flex-col gap-4">
            <DhBadge tone="emerald">Engineering Blog · {posts.length} Essays</DhBadge>
            <h1 className="text-4xl font-medium tracking-tight text-ink sm:text-5xl">
              Complete walkthroughs, including the{" "}
              <span className="font-pixel text-signal-emerald">architecture</span> underneath.
            </h1>
            <p className="text-base leading-relaxed text-ink-muted">
              Deep engineering essays covering how LatticeJS compiles applications into a{" "}
              <span className="font-pixel text-ink">serializable</span> Application Graph, runs
              static AST analysis, and handles high-throughput HTTP and financial sagas.
            </p>
          </header>

          <DhBackgroundSurface
            variant="embers"
            className="rounded-2xl border border-signal-emerald/35"
          >
            <dl className="grid grid-cols-2 divide-y divide-line sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              {stats.map((stat) => (
                <div key={stat.label} className="flex flex-col gap-1.5 p-5">
                  <dt className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-signal-emerald">
                    <stat.icon className="size-3.5 text-signal-emerald" />
                    {stat.label}
                  </dt>
                  <dd className="font-mono text-2xl font-semibold text-ink">{stat.value}</dd>
                </div>
              ))}
            </dl>
          </DhBackgroundSurface>

          {tags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 font-mono text-xs text-ink-muted">Topics:</span>
              {tags.map((entry) => (
                <Link
                  key={entry.tag}
                  href={`/blogs/tags/${entry.tag}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-well px-3 py-1 font-mono text-xs text-ink-subtle transition-colors hover:border-signal-emerald hover:text-signal-emerald"
                >
                  <span>{entry.tag}</span>
                  <span className="text-[10px] text-ink-faint">{entry.count}</span>
                </Link>
              ))}
            </div>
          ) : null}

          {[...series.entries()].map(([name, entries]) => (
            <section key={name} className="flex flex-col gap-4 border-t border-line pt-10">
              <div className="flex flex-col gap-2">
                <Eyebrow>{name}</Eyebrow>
                <p className="max-w-2xl text-sm text-ink-muted">
                  Step-by-step essays connecting theory to running code in the LatticeJS repository.
                </p>
              </div>
              <ReadingPath posts={[...entries].sort((a, b) => (a.part ?? 0) - (b.part ?? 0))} />
            </section>
          ))}

          {standalone.length > 0 ? (
            <section className="flex flex-col gap-6 border-t border-line pt-10">
              <Eyebrow>Standalone Essays</Eyebrow>
              <div className="grid gap-6 md:grid-cols-2">
                {standalone.map((post, index) => (
                  <Reveal key={post.slug} delay={index * 60} className="h-full">
                    <Card href={post.href} variant="wash" className="h-full">
                      <article className="flex h-full flex-col gap-3">
                        <span className="font-mono text-caption uppercase text-signal-emerald">
                          {post.dateLabel} · {post.readingMinutes} min
                        </span>
                        <h2 className="text-lg font-medium text-ink">{post.title}</h2>
                        <p className="text-sm text-ink-muted">{post.description}</p>
                        <span className="mt-auto inline-flex items-center gap-1 font-mono text-xs text-signal-emerald">
                          Read essay <ArrowRight className="size-3.5" />
                        </span>
                      </article>
                    </Card>
                  </Reveal>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </section>
      <DhCtaBanner />
    </>
  )
}
