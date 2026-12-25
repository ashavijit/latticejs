"use client"

import { ArrowRight, Menu, Search, X } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { ScrollProgressBar } from "@/components/kit/motion-primitives"
import { openCommandPalette } from "@/components/site/command-palette"
import { ThemeToggle } from "@/components/site/theme-toggle"
import { navLinks, site } from "@/lib/site"
import { cn } from "@/lib/utils"

/** Announcement banner + sticky ruled TopNav matching aether-docs UX in emerald green. */
export function TopNav() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: close mobile menu on route change.
  useEffect(() => setOpen(false), [pathname])

  return (
    <>
      <ScrollProgressBar />

      {/* Top Announcement Bar */}
      <div className="relative z-40 border-b border-line bg-well/95 text-xs">
        <div className="dh-ruled-inner flex flex-wrap items-center justify-between gap-2 py-2">
          <Link
            href="/why-latticejs"
            className="group inline-flex items-center gap-2 font-mono text-[11px] text-ink-subtle hover:text-ink"
          >
            <span className="size-2 rounded-full bg-signal-emerald" aria-hidden="true" />
            <span className="font-semibold uppercase tracking-wider text-signal-emerald">
              Why LatticeJS
            </span>
            <span className="text-ink-faint">/</span>
            <span>
              Compare vs NestJS · Fastify · Hono — v{site.version} unscoped &amp; green UI live
            </span>
            <ArrowRight className="size-3 text-signal-emerald transition-transform group-hover:translate-x-0.5" />
          </Link>

          <div className="hidden items-center gap-4 font-mono text-[11px] text-ink-muted md:flex">
            <Link href="/docs/getting-started/quickstart" className="hover:text-signal-emerald">
              Quickstart
            </Link>
            <Link href="/components" className="hover:text-signal-emerald">
              UI Kit
            </Link>
            <a
              href={site.repo}
              target="_blank"
              rel="noreferrer noopener"
              className="hover:text-signal-emerald"
            >
              GitHub
            </a>
          </div>
        </div>
      </div>

      {/* Main Sticky Ruled Navbar */}
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="dh-ruled-inner flex h-16 items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5 text-ink hover:text-signal-emerald">
              <span className="relative flex size-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal-emerald opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-signal-emerald" />
              </span>
              <span className="font-pixel text-lg font-normal tracking-tight text-ink">
                {site.wordmark}
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden items-center gap-5 lg:flex">
              {navLinks.map((link) => {
                const active =
                  pathname === link.href || (link.href !== "/" && pathname.startsWith(link.href))
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={cn(
                      "whitespace-nowrap font-mono text-xs transition-colors",
                      active ? "text-signal-emerald font-medium" : "text-ink-muted hover:text-ink",
                    )}
                  >
                    {link.label}
                  </Link>
                )
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={openCommandPalette}
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-well px-2.5 font-mono text-xs text-ink-muted transition-colors hover:border-signal-emerald/50 hover:text-ink"
              aria-label="Open command palette"
            >
              <Search className="size-3.5 text-signal-emerald" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="rounded border border-line-strong bg-raised px-1.5 py-0.5 text-[10px] text-ink-faint">
                ⌘K
              </kbd>
            </button>

            <ThemeToggle />

            <Link
              href="/docs/getting-started/quickstart"
              className="hidden h-8 items-center gap-1.5 rounded-lg bg-signal-emerald px-3 font-mono text-xs font-medium text-dh-on-accent transition-opacity hover:opacity-90 sm:inline-flex"
            >
              <span>Get started</span>
              <ArrowRight className="size-3" />
            </Link>

            <button
              type="button"
              aria-label={open ? "Close navigation" : "Open navigation"}
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="flex size-8 items-center justify-center rounded-lg border border-line text-ink lg:hidden"
            >
              {open ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
          </div>
        </div>

        {open ? (
          <nav className="border-t border-line bg-well px-5 py-4 lg:hidden">
            <ul className="grid grid-cols-2 gap-2.5">
              {navLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="block rounded-lg border border-line bg-raised px-3 py-2 font-mono text-xs text-ink-subtle hover:border-signal-emerald hover:text-ink"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>
    </>
  )
}
