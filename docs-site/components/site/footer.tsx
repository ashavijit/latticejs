"use client"

import { Check, Copy } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { DhStatusDot } from "@/components/dh/primitives"
import { BackToTopButton } from "@/components/kit/motion-primitives"
import { ThemeToggle } from "@/components/site/theme-toggle"
import { footerColumns, site } from "@/lib/site"

/** Ruled multi-column footer inspired by aether-docs + designs.here footer-glow. */
export function Footer() {
  const [copied, setCopied] = useState(false)

  const copyInstall = () => {
    void navigator.clipboard.writeText("pnpm add latticejs")
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <footer className="dh-ruled-band bg-well">
      <div className="dh-ruled-inner py-14">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-4">
            <Link href="/" className="font-pixel text-2xl leading-none tracking-tight text-ink">
              {site.wordmark}
            </Link>
            <p className="max-w-xs text-xs leading-relaxed text-ink-muted">{site.description}</p>

            <div className="mt-1 flex max-w-xs items-center justify-between gap-2 rounded-xl border border-line-strong bg-raised px-3 py-2 font-mono text-xs">
              <code className="truncate text-ink">
                <span className="text-signal-emerald">$</span> pnpm add latticejs
              </code>
              <button
                type="button"
                onClick={copyInstall}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-well px-2 py-1 text-[11px] text-ink-subtle hover:border-signal-emerald hover:text-ink"
              >
                {copied ? (
                  <>
                    <Check className="size-3 text-signal-emerald" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="pt-1">
              <DhStatusDot state="live" label={`v${site.version} · Cloudflare Static Edge`} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:col-span-8">
            {footerColumns.map((column) => (
              <div key={column.heading} className="flex flex-col gap-3">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-signal-emerald">
                  {column.heading}
                </span>
                <ul className="flex flex-col gap-2">
                  {column.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="text-xs text-ink-muted transition-colors hover:text-ink"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
          <p className="font-mono text-[11px] text-ink-faint">
            LatticeJS · MIT License · {site.url}
          </p>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <BackToTopButton />
          </div>
        </div>
      </div>
    </footer>
  )
}
