import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ReadingPath } from "@/components/blog/reading-path"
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
    description: `Every post tagged ${tag}.`,
  }
}

export default async function TagPage({ params }: PageProps) {
  const { tag } = await params
  const posts = getPostsByTag(tag)
  if (posts.length === 0) notFound()

  const others = getTags().filter((entry) => entry.tag !== tag)

  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 py-16">
      <header className="flex flex-col gap-5 pb-10">
        <Link
          href="/blogs"
          className="flex w-fit items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="size-3" />
          All writing
        </Link>

        <Eyebrow pulse>Tag</Eyebrow>

        <h1 className="text-heading font-normal tracking-[-1.12px] text-ink sm:text-heading-lg">
          {tag}
        </h1>

        <p className="text-body text-ink-muted">
          {posts.length} {posts.length === 1 ? "post" : "posts"} tagged {tag}.
        </p>
      </header>

      <ReadingPath posts={posts} />

      {others.length > 0 ? (
        <section className="mt-16 flex flex-col gap-4 border-t border-line pt-8">
          <Eyebrow>Other tags</Eyebrow>
          <ul className="flex flex-wrap gap-2">
            {others.map((entry) => (
              <li key={entry.tag}>
                <Link
                  href={`/blogs/tags/${entry.tag}`}
                  className="flex items-center gap-2 rounded-[3px] border border-line px-3 py-[6px] text-body-sm text-ink-muted hover:border-line-strong hover:text-ink"
                >
                  {entry.tag}
                  <span className="font-mono text-caption text-ink-faint">{entry.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
