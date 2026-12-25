import { ArrowLeft, ArrowRight, Clock } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ReadingProgress } from "@/components/blog/reading-progress"
import { BlogShareButtonAndModal } from "@/components/blog/share-modal"
import { DhBreadcrumbs } from "@/components/dh/controls"
import { DhBadge } from "@/components/dh/primitives"
import { JsonLd } from "@/components/seo/json-ld"
import { DocArticleFooterBar } from "@/components/site/doc-article-chrome"
import { Toc } from "@/components/site/toc"
import { findPost, getNeighbours, getPosts } from "@/lib/blog"
import { getHeadings } from "@/lib/content"
import { renderDoc } from "@/lib/mdx"
import { buildBlogSchema, pageMetadata } from "@/lib/seo"
import { site } from "@/lib/site"

interface PageProps {
  params: Promise<{ slug: string }>
}

export function generateStaticParams(): { slug: string }[] {
  return getPosts().map((post) => ({ slug: post.slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const post = findPost((await params).slug)
  if (post === undefined) return {}

  return pageMetadata({
    title: post.title,
    description: post.description,
    path: post.href,
    type: "article",
    publishedTime: `${post.date}T00:00:00Z`,
    keywords: post.tags,
  })
}

export default async function BlogPostPage({ params }: PageProps) {
  const post = findPost((await params).slug)
  if (post === undefined) notFound()

  const content = await renderDoc(post.body)
  const headings = getHeadings(post.body)
  const { previous, next, inSeries } = getNeighbours(post)

  return (
    <div className="dh-ruled-inner py-12 sm:py-16">
      <JsonLd
        data={buildBlogSchema({
          title: post.title,
          description: post.description,
          href: post.href,
          date: post.date,
          readingMinutes: post.readingMinutes,
          tags: post.tags,
        })}
      />
      <ReadingProgress targetId="post-body" />

      <div className="grid grid-cols-1 gap-10 xl:grid-cols-12">
        <article id="post-body" className="min-w-0 xl:col-span-9">
          <header className="mb-8 flex flex-col gap-4 border-b border-line pb-8">
            <DhBreadcrumbs items={[{ label: "Writing", href: "/blogs" }, { label: post.title }]} />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <DhBadge tone="emerald">
                  {post.series !== undefined && post.part !== undefined
                    ? `${post.series} · Part ${post.part}`
                    : "Engineering Note"}
                </DhBadge>
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-ink-muted">
                  <Clock className="size-3.5 text-signal-emerald" />
                  {post.dateLabel} · {post.readingMinutes} min read
                </span>
              </div>
              <BlogShareButtonAndModal
                title={post.title}
                description={post.description}
                url={`${site.url}${post.href}`}
              />
            </div>

            <h1 className="text-3xl font-medium tracking-tight text-ink sm:text-4xl">
              {post.title}
            </h1>
            <p className="text-base leading-relaxed text-ink-muted">{post.description}</p>

            <div className="flex flex-wrap items-center gap-2">
              {post.tags.map((tag) => (
                <Link
                  key={tag}
                  href={`/blogs/tags/${tag}`}
                  className="rounded-full border border-line bg-well px-2.5 py-0.5 font-mono text-[11px] text-ink-subtle hover:border-signal-emerald hover:text-signal-emerald"
                >
                  #{tag}
                </Link>
              ))}
            </div>
          </header>

          <div className="prose">{content}</div>

          <DocArticleFooterBar
            url={`${site.url}${post.href}`}
            title={post.title}
            description={post.description}
          />

          {previous !== undefined || next !== undefined ? (
            <nav className="mt-10 grid gap-4 border-t border-line pt-8 sm:grid-cols-2">
              {previous !== undefined ? (
                <Link
                  href={previous.href}
                  className="group flex flex-col gap-1.5 rounded-xl border border-line bg-well p-4 transition-colors hover:border-signal-emerald"
                >
                  <span className="flex items-center gap-1.5 font-mono text-xs text-ink-muted">
                    <ArrowLeft className="size-3.5 text-signal-emerald" />
                    {inSeries && previous.part !== undefined ? `Part ${previous.part}` : "Previous"}
                  </span>
                  <span className="font-mono text-sm font-medium text-ink group-hover:text-signal-emerald">
                    {previous.title}
                  </span>
                </Link>
              ) : (
                <span />
              )}

              {next !== undefined ? (
                <Link
                  href={next.href}
                  className="group flex flex-col items-end gap-1.5 rounded-xl border border-line bg-well p-4 text-right transition-colors hover:border-signal-emerald sm:col-start-2"
                >
                  <span className="flex items-center gap-1.5 font-mono text-xs text-ink-muted">
                    {inSeries && next.part !== undefined ? `Part ${next.part}` : "Next"}
                    <ArrowRight className="size-3.5 text-signal-emerald" />
                  </span>
                  <span className="font-mono text-sm font-medium text-ink group-hover:text-signal-emerald">
                    {next.title}
                  </span>
                </Link>
              ) : null}
            </nav>
          ) : null}
        </article>

        <aside className="hidden border-l border-line pl-6 xl:col-span-3 xl:block">
          <div className="dh-scroll-hover sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
            <Toc headings={headings} />
          </div>
        </aside>
      </div>
    </div>
  )
}
