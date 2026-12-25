import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { JsonLd } from "@/components/seo/json-ld"
import { DocArticleFooterBar, DocArticleHeader } from "@/components/site/doc-article-chrome"
import { Pager } from "@/components/site/pager"
import { Toc } from "@/components/site/toc"
import { findPage, getAllPages, getHeadings, getPager, SECTIONS } from "@/lib/content"
import { renderDoc } from "@/lib/mdx"
import { buildDocSchema, pageMetadata } from "@/lib/seo"
import { site } from "@/lib/site"

interface PageProps {
  params: Promise<{ slug: string[] }>
}

export function generateStaticParams(): { slug: string[] }[] {
  return getAllPages().map((page) => ({ slug: [...page.slug] }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = findPage((await params).slug)
  if (page === undefined) return {}
  return pageMetadata({
    title: page.title,
    description: page.description,
    path: page.href,
    type: "article",
  })
}

export default async function DocPage({ params }: PageProps) {
  const { slug } = await params
  const page = findPage(slug)
  if (page === undefined) notFound()

  const [content, headings, pager] = [
    await renderDoc(page.body),
    getHeadings(page.body),
    getPager(page),
  ]
  const section = SECTIONS.find((entry) => entry.slug === page.section)

  return (
    <div className="grid grid-cols-1 gap-10 xl:grid-cols-9">
      <JsonLd
        data={buildDocSchema({
          title: page.title,
          description: page.description,
          href: page.href,
          sectionLabel: section?.label ?? page.section,
        })}
      />
      <article className="min-w-0 xl:col-span-7">
        <DocArticleHeader
          title={page.title}
          sectionLabel={section?.label ?? page.section}
          href={page.href}
          source={page.source}
          headings={headings}
        />

        <div className="prose">{content}</div>

        <DocArticleFooterBar url={`${site.url}${page.href}`} />
        <Pager previous={pager.previous} next={pager.next} />
      </article>

      <aside className="hidden border-l border-line pl-6 xl:col-span-2 xl:block">
        <div className="dh-scroll-hover sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
          <Toc headings={headings} />
        </div>
      </aside>
    </div>
  )
}
