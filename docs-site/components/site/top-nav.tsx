"use client"

import { Menu, Search, X } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { openCommandPalette } from "@/components/site/command-palette"
import { ThemeToggle } from "@/components/site/theme-toggle"
import { Button } from "@/components/ui/button"
import { StatusPulse } from "@/components/ui/mono"
import { navLinks, site } from "@/lib/site"
import { cn } from "@/lib/utils"

/** Sticky header. One bar, no sidebar, no mega-menu — the surface stays uncluttered. */
export function TopNav() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: close mobile menu on route change.
  useEffect(() => setOpen(false), [pathname])

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-canvas/85 backdrop-blur-[2px]">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-6">
        <Link href="/" className="flex items-center gap-2 text-ink hover:text-ink">
          <StatusPulse />
          <span className="font-mono text-caption uppercase tracking-[0.08em]">
            {site.wordmark}
          </span>
        </Link>

        <nav className="hidden items-center gap-6 md:flex">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                "text-body-sm uppercase",
                pathname.startsWith(link.href) && link.href !== "/docs"
                  ? "text-ink"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          <button
            type="button"
            onClick={openCommandPalette}
            className="flex h-9 items-center gap-2 rounded-[3px] border border-line px-3 text-ink-muted hover:border-line-strong hover:text-ink"
            aria-label="Search documentation"
          >
            <Search className="size-4" />
            <span className="hidden text-body-sm lg:inline">Search</span>
            <kbd className="hidden font-mono text-caption uppercase text-ink-faint lg:inline">
              ⌘K
            </kbd>
          </button>

          <ThemeToggle />
          <Button href={site.repo} variant="ghost" className="hidden h-9 sm:inline-flex">
            GitHub
          </Button>
          <Button href="/docs" variant="light" className="hidden h-9 sm:inline-flex">
            Read the docs
          </Button>

          <button
            type="button"
            aria-label={open ? "Close navigation" : "Open navigation"}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex size-9 items-center justify-center rounded-[3px] border border-line-strong text-ink md:hidden"
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </div>

      {open ? (
        <nav className="border-t border-line px-6 py-4 md:hidden">
          <ul className="flex flex-col gap-3">
            {navLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-body-sm uppercase text-ink-muted hover:text-ink"
                >
                  {link.label}
                </Link>
              </li>
            ))}
            <li>
              <a
                href={site.repo}
                target="_blank"
                rel="noreferrer noopener"
                className="text-body-sm uppercase text-ink-muted hover:text-ink"
              >
                GitHub
              </a>
            </li>
          </ul>
        </nav>
      ) : null}
    </header>
  )
}
