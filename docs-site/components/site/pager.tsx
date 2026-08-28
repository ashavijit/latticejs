import { ArrowLeft, ArrowRight } from "lucide-react"
import Link from "next/link"
import type { DocPage } from "@/lib/content"

/** Previous/next links, positioned from the flat reading order in `lib/content`. */
export function Pager({
  previous,
  next,
}: {
  previous: DocPage | undefined
  next: DocPage | undefined
}) {
  if (previous === undefined && next === undefined) return null

  return (
    <nav className="mt-16 grid gap-4 border-t border-line pt-8 sm:grid-cols-2">
      {previous !== undefined ? (
        <Link
          href={previous.href}
          className="group flex flex-col gap-2 rounded-[10px] border border-line p-5 hover:border-line-strong"
        >
          <span className="flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
            <ArrowLeft className="size-3" />
            Previous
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
            Next
            <ArrowRight className="size-3" />
          </span>
          <span className="text-body text-ink">{next.title}</span>
        </Link>
      ) : null}
    </nav>
  )
}
