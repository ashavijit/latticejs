"use client"

import { Command } from "cmdk"
import { CornerDownLeft, FileText, Hash, Search } from "lucide-react"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import type { SearchEntry } from "@/lib/content"

/** Anything can ask for the palette by dispatching this — no context plumbing required. */
export const OPEN_SEARCH_EVENT = "lattice:open-search"

export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_SEARCH_EVENT))
}

/**
 * ⌘K navigation over the documentation.
 *
 * The index is built on the server from the same content tree that produces the routes,
 * so a new markdown file is searchable without touching this component. Entries are
 * pages and their second-level headings, which is the granularity people actually
 * navigate by.
 */
export function CommandPalette({ index }: { index: readonly SearchEntry[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }

    const onRequest = (): void => setOpen(true)

    document.addEventListener("keydown", onKey)
    window.addEventListener(OPEN_SEARCH_EVENT, onRequest)
    return () => {
      document.removeEventListener("keydown", onKey)
      window.removeEventListener(OPEN_SEARCH_EVENT, onRequest)
    }
  }, [])

  const go = useCallback(
    (href: string): void => {
      setOpen(false)
      router.push(href)
    },
    [router],
  )

  // Grouped for display; the order follows the sidebar because the index does.
  const groups = index.reduce<Map<string, SearchEntry[]>>((accumulator, entry) => {
    const list = accumulator.get(entry.section) ?? []
    list.push(entry)
    accumulator.set(entry.section, list)
    return accumulator
  }, new Map())

  return (
    <Command.Dialog
      open={open}
      onOpenChange={setOpen}
      label="Search documentation"
      shouldFilter
      className="fixed inset-0 z-[100]"
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape is handled by the dialog itself. */}
      <div
        className="absolute inset-0 bg-[#050505]/70 backdrop-blur-[2px]"
        onClick={() => setOpen(false)}
      />

      <div className="absolute left-1/2 top-[12vh] w-[min(92vw,620px)] -translate-x-1/2 overflow-hidden rounded-[10px] border border-line-strong bg-canvas shadow-none">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-4 shrink-0 text-ink-faint" />
          <Command.Input
            autoFocus
            placeholder="Search the documentation…"
            className="h-12 w-full bg-transparent text-body text-ink outline-none placeholder:text-ink-faint"
          />
          <kbd className="hidden shrink-0 rounded-[3px] border border-line px-[6px] py-px font-mono text-caption uppercase text-ink-faint sm:block">
            esc
          </kbd>
        </div>

        <Command.List className="max-h-[52vh] overflow-y-auto p-2">
          <Command.Empty className="px-3 py-8 text-center text-body-sm text-ink-muted">
            Nothing matches that.
          </Command.Empty>

          {[...groups.entries()].map(([section, entries]) => (
            <Command.Group
              key={section}
              heading={section}
              className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[-0.24px] [&_[cmdk-group-heading]]:text-ink-faint"
            >
              {entries.map((entry) => (
                <Command.Item
                  key={entry.href}
                  value={`${entry.page ?? ""} ${entry.title} ${entry.section}`}
                  onSelect={() => go(entry.href)}
                  className="flex cursor-pointer items-center gap-3 rounded-[3px] px-3 py-2 text-body-sm text-ink-muted data-[selected=true]:bg-raised data-[selected=true]:text-ink"
                >
                  {entry.kind === "page" ? (
                    <FileText className="size-4 shrink-0 text-ink-faint" />
                  ) : (
                    <Hash className="size-4 shrink-0 text-ink-faint" />
                  )}

                  <span className="truncate">{entry.title}</span>

                  {entry.page !== undefined ? (
                    <span className="truncate font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
                      {entry.page}
                    </span>
                  ) : null}

                  <CornerDownLeft className="ml-auto size-3 shrink-0 opacity-0 data-[selected=true]:opacity-100" />
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
      </div>
    </Command.Dialog>
  )
}
