import Link from "next/link"
import { Eyebrow, StatusPulse } from "@/components/ui/mono"
import { footerColumns, site } from "@/lib/site"

/** Link columns separated by generous gaps — no dividers. */
export function Footer() {
  return (
    <footer className="border-t border-line bg-canvas">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-14 px-6 py-24">
        <div className="grid gap-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="flex flex-col gap-4">
            <Link href="/" className="flex items-center gap-2 text-ink hover:text-ink">
              <StatusPulse />
              <span className="font-mono text-caption uppercase tracking-[0.08em]">
                {site.wordmark}
              </span>
            </Link>
            <p className="max-w-xs text-body-sm text-ink-muted">{site.tagline}</p>
          </div>

          {footerColumns.map((column) => (
            <div key={column.heading} className="flex flex-col gap-4">
              <Eyebrow className="text-ink">{column.heading}</Eyebrow>
              <ul className="flex flex-col gap-2">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="text-body-sm text-ink-muted hover:text-ink">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
            MIT licensed · Docs generated from the repository
          </p>
          <a
            href={site.repo}
            target="_blank"
            rel="noreferrer noopener"
            className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted hover:text-ink"
          >
            github.com/ashavijit/latticejs
          </a>
        </div>
      </div>
    </footer>
  )
}
