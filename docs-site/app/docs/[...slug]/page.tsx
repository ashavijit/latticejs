import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Pager } from "@/components/site/pager"
import { Toc } from "@/components/site/toc"
import { Eyebrow } from "@/components/ui/mono"
import { findPage, getAllPages, getHeadings, getPager, SECTIONS } from "@/lib/content"
import { renderDoc } from "@/lib/mdx"

interface PageProps {
  params: Promise<{ slug: string[] }>
}

/** Every markdown file under `docs/` becomes a static route. */
export function generateStaticParams(): { slug: string[] }[] {
  return getAllPages().map((page) => ({ slug: [...page.slug] }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = findPage((await params).slug)
  if (page === undefined) return {}

  return { title: page.title, description: page.description }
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
    <div className="flex gap-16 py-16">
      <article className="min-w-0 flex-1 pb-8">
        {/* The lede stays in the body: the markdown's own first paragraph is the page's
            introduction, so repeating it here would show the same sentence twice. */}
        <header className="flex flex-col gap-3 pb-8">
          <Eyebrow pulse>{section?.label ?? page.section}</Eyebrow>
          <h1 className="text-heading font-normal tracking-[-1.12px] text-ink">{page.title}</h1>
        </header>

        <div className="prose">{content}</div>

        <Pager previous={pager.previous} next={pager.next} />
      </article>

      <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-56 shrink-0 overflow-y-auto py-16 xl:block">
        <Toc headings={headings} />
      </aside>
    </div>
  )
}
