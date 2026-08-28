import { ArrowLeft, ArrowRight, Clock } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ReadingProgress } from "@/components/blog/reading-progress"
import { Toc } from "@/components/site/toc"
import { Eyebrow } from "@/components/ui/mono"
import { findPost, getNeighbours, getPosts } from "@/lib/blog"
import { getHeadings } from "@/lib/content"
import { renderDoc } from "@/lib/mdx"

interface PageProps {
  params: Promise<{ slug: string }>
}

export function generateStaticParams(): { slug: string }[] {
  return getPosts().map((post) => ({ slug: post.slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const post = findPost((await params).slug)
  if (post === undefined) return {}

  return {
    title: post.title,
    description: post.description,
    openGraph: { title: post.title, description: post.description, type: "article" },
  }
}

export default async function BlogPostPage({ params }: PageProps) {
  const post = findPost((await params).slug)
  if (post === undefined) notFound()

  const content = await renderDoc(post.body)
  const headings = getHeadings(post.body)
  const { previous, next, inSeries } = getNeighbours(post)

  return (
    <div className="mx-auto flex w-full max-w-[1440px] gap-16 px-6 py-16 xl:px-10">
      <ReadingProgress targetId="post-body" />

      <article id="post-body" className="mx-auto min-w-0 max-w-3xl flex-1">
        <header className="flex flex-col gap-4 pb-10">
          <div className="flex flex-wrap items-center gap-4">
            <Eyebrow pulse>
              {post.series !== undefined && post.part !== undefined
                ? `${post.series} · Part ${post.part}`
                : "Writing"}
            </Eyebrow>
            <span className="flex items-center gap-[6px] font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
              <Clock className="size-3" />
              {post.readingMinutes} min read
            </span>
          </div>

          <h1 className="text-heading font-normal tracking-[-1.12px] text-ink sm:text-heading-lg sm:tracking-[-1.1px]">
            {post.title}
          </h1>

          <p className="text-body text-ink-muted">{post.description}</p>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            {post.tags.map((tag) => (
              <Link
                key={tag}
                href={`/blogs/tags/${tag}`}
                className="rounded-[3px] border border-line px-2 py-px font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint hover:border-line-strong hover:text-ink"
              >
                {tag}
              </Link>
            ))}
          </div>
        </header>

        <div className="prose">{content}</div>

        {previous !== undefined || next !== undefined ? (
          <nav className="mt-16 grid gap-4 border-t border-line pt-8 sm:grid-cols-2">
            {previous !== undefined ? (
              <Link
                href={previous.href}
                className="group flex flex-col gap-2 rounded-[10px] border border-line p-5 hover:border-line-strong"
              >
                <span className="flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
                  <ArrowLeft className="size-3" />
                  {inSeries && previous.part !== undefined ? `Part ${previous.part}` : "Previous"}
                </span>
                <span className="text-body text-ink">{previous.title}</span>
              </Link>
            ) : (
              <span />
            )}

            {next !== undefined ? (
              <Link
                href={next.href}
                className="group flex flex-col items-end gap-2 rounded-[10px] border border-line p-5 text-right hover:border-line-strong sm:col-start-2"
              >
                <span className="flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
                  {inSeries && next.part !== undefined ? `Part ${next.part}` : "Next"}
                  <ArrowRight className="size-3" />
                </span>
                <span className="text-body text-ink">{next.title}</span>
              </Link>
            ) : null}
          </nav>
        ) : null}
      </article>

      <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-56 shrink-0 overflow-y-auto py-1 xl:block">
        <Toc headings={headings} />
      </aside>
    </div>
  )
}
