import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ReadingPath } from "@/components/blog/reading-path"
import { DhBreadcrumbs } from "@/components/dh/controls"
import { DhBadge } from "@/components/dh/primitives"
import { Eyebrow } from "@/components/ui/mono"
import { getPostsByTag, getTags } from "@/lib/blog"

interface PageProps {
  params: Promise<{ tag: string }>
}

export function generateStaticParams(): { tag: string }[] {
  return getTags().map((entry) => ({ tag: entry.tag }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { tag } = await params
  return {
    title: `Tagged “${tag}”`,
    description: `Every LatticeJS post tagged ${tag}.`,
  }
}

export default async function TagPage({ params }: PageProps) {
  const { tag } = await params
  const posts = getPostsByTag(tag)
  if (posts.length === 0) notFound()

  const others = getTags().filter((entry) => entry.tag !== tag)

  return (
    <div className="dh-ruled-inner py-14 sm:py-16">
      <header className="flex flex-col gap-4 border-b border-line pb-10">
        <DhBreadcrumbs items={[{ label: "Writing", href: "/blogs" }, { label: `#${tag}` }]} />

        <Link
          href="/blogs"
          className="inline-flex w-fit items-center gap-2 font-mono text-xs text-ink-muted hover:text-signal-emerald"
        >
          <ArrowLeft className="size-3.5" />
          All engineering posts
        </Link>

        <DhBadge tone="emerald" className="w-fit">
          Topic Tag
        </DhBadge>

        <h1 className="text-3xl font-medium tracking-tight text-ink sm:text-4xl">#{tag}</h1>

        <p className="text-sm text-ink-muted">
          {posts.length} {posts.length === 1 ? "post" : "posts"} tagged {tag}.
        </p>
      </header>

      <div className="pt-8">
        <ReadingPath posts={posts} />
      </div>

      {others.length > 0 ? (
        <section className="mt-14 flex flex-col gap-4 border-t border-line pt-8">
          <Eyebrow>Explore other tags</Eyebrow>
          <ul className="flex flex-wrap gap-2">
            {others.map((entry) => (
              <li key={entry.tag}>
                <Link
                  href={`/blogs/tags/${entry.tag}`}
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-well px-3 py-1 font-mono text-xs text-ink-subtle hover:border-signal-emerald hover:text-signal-emerald"
                >
                  {entry.tag}
                  <span className="text-[10px] text-ink-faint">{entry.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
