"use client"

import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { motion } from "motion/react"
import Link from "next/link"
import { type ReactNode, useId, useState } from "react"
import { SPRING_LAYOUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { DhButton, DhKeyChip, DhRimButton } from "./primitives"

/** Interactive morphing top status island (`rest` -> `busy` -> `done`). */
export function DhStatusIsland({
  rest = "main · v0.1.0",
  busy = "Verifying 40 suites...",
  done = "427 tests green",
}: {
  rest?: string
  busy?: string
  done?: string
}) {
  const [state, setState] = useState<"rest" | "busy" | "done">("rest")

  const trigger = () => {
    if (state === "busy") return
    setState("busy")
    window.setTimeout(() => {
      setState("done")
      window.setTimeout(() => setState("rest"), 2200)
    }, 1400)
  }

  return (
    <button
      type="button"
      className="dh-island"
      data-state={state}
      onClick={trigger}
      title="Click to run simulated verify cycle"
    >
      {state === "rest" ? (
        <span className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-[#22c55e]" aria-hidden="true" />
          <span>{rest}</span>
        </span>
      ) : null}
      {state === "busy" ? (
        <span className="relative z-10 flex items-center gap-2">
          <span className="dh-spinner" aria-hidden="true" />
          <span>{busy}</span>
        </span>
      ) : null}
      {state === "done" ? (
        <span className="flex items-center gap-1.5 text-[#34d399]">
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
          <span>{done}</span>
        </span>
      ) : null}
    </button>
  )
}

/** Sliding emerald pill segmented control (designs.here segmented-control). */
export function DhSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: readonly { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  className?: string
}) {
  const layoutId = useId()
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-lg border border-line bg-well p-1",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.id === value
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={cn(
              "relative rounded-md px-3 py-1 font-mono text-xs transition-colors",
              active ? "text-dh-on-accent font-medium" : "text-ink-muted hover:text-ink",
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                transition={SPRING_LAYOUT}
                className="absolute inset-0 rounded-md bg-signal-emerald"
              />
            ) : null}
            <span className="relative z-10">{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Tab bar with shared spring indicator. */
export function DhTabs<T extends string>({
  items,
  active,
  onSelect,
}: {
  items: readonly { id: T; label: string }[]
  active: T
  onSelect: (id: T) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-wrap gap-1 border-b border-line pb-2">
      {items.map((item) => {
        const isCurrent = item.id === active
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={cn(
              "relative px-3 py-1.5 font-mono text-xs transition-colors",
              isCurrent ? "text-signal-emerald" : "text-ink-muted hover:text-ink",
            )}
          >
            {item.label}
            {isCurrent ? (
              <motion.span
                layoutId={id}
                transition={SPRING_LAYOUT}
                className="absolute right-1 -bottom-[9px] left-1 h-0.5 bg-signal-emerald"
              />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** Grouped side navigation with sliding active indicator. */
export function DhSideNav({
  items,
  activeId,
  onSelect,
}: {
  items: readonly { id: string; label: string; group: string }[]
  activeId: string
  onSelect: (id: string) => void
}) {
  const id = useId()
  const groups = Array.from(new Set(items.map((item) => item.group)))
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-line bg-well p-3">
      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-1">
          <span className="px-2 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
            {group}
          </span>
          {items
            .filter((item) => item.group === group)
            .map((item) => {
              const active = item.id === activeId
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    "relative flex items-center rounded-md px-2.5 py-1.5 text-left font-mono text-xs transition-colors",
                    active ? "text-dh-on-accent font-medium" : "text-ink-subtle hover:text-ink",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId={id}
                      transition={SPRING_LAYOUT}
                      className="absolute inset-0 rounded-md bg-signal-emerald"
                    />
                  ) : null}
                  <span className="relative z-10">{item.label}</span>
                </button>
              )
            })}
        </div>
      ))}
    </div>
  )
}

/** Accordion item list with smooth reveal. */
export function DhAccordion({
  items,
}: {
  items: readonly { id: string; title: string; body: string }[]
}) {
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null)
  return (
    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised">
      {items.map((item) => {
        const isOpen = openId === item.id
        return (
          <div key={item.id}>
            <button
              type="button"
              onClick={() => setOpenId(isOpen ? null : item.id)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left font-mono text-xs font-medium text-ink transition-colors hover:bg-well"
            >
              <span>{item.title}</span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-signal-emerald transition-transform duration-200",
                  isOpen ? "rotate-180" : "",
                )}
              />
            </button>
            {isOpen ? (
              <div className="border-t border-line bg-well/60 px-4 py-3 text-sm text-ink-subtle">
                {item.body}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** Breadcrumb path bar. */
export function DhBreadcrumbs({ items }: { items: readonly { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
      {items.map((item, idx) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          {idx > 0 ? <ChevronRight className="size-3 text-ink-faint" aria-hidden="true" /> : null}
          {item.href ? (
            <Link href={item.href} className="text-ink-muted hover:text-signal-emerald">
              {item.label}
            </Link>
          ) : (
            <span className="text-signal-emerald">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  )
}

/** Sliding-pill pagination control. */
export function DhPagination({ totalPages = 6 }: { totalPages?: number }) {
  const [page, setPage] = useState(2)
  const id = useId()
  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-well p-1.5">
      <button
        type="button"
        onClick={() => setPage((p) => Math.max(1, p - 1))}
        className="rounded-md px-2 py-1 font-mono text-xs text-ink-muted hover:text-ink"
      >
        Prev
      </button>
      <div className="flex items-center gap-1">
        {Array.from({ length: totalPages }).map((_, idx) => {
          const num = idx + 1
          const active = num === page
          return (
            <button
              key={num}
              type="button"
              onClick={() => setPage(num)}
              className={cn(
                "relative size-7 rounded-md font-mono text-xs",
                active ? "text-dh-on-accent font-medium" : "text-ink-muted hover:text-ink",
              )}
            >
              {active ? (
                <motion.span
                  layoutId={id}
                  transition={SPRING_LAYOUT}
                  className="absolute inset-0 rounded-md bg-signal-emerald"
                />
              ) : null}
              <span className="relative z-10">{num}</span>
            </button>
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
        className="rounded-md px-2 py-1 font-mono text-xs text-ink-muted hover:text-ink"
      >
        Next
      </button>
    </div>
  )
}

/** Action dropdown menu demo with shortcuts and divider. */
export function DhDropdownMenu() {
  const [open, setOpen] = useState(false)
  const [lastAction, setLastAction] = useState("inspect")
  const actions = [
    { id: "inspect", label: "Inspect Graph", shortcut: "⌘G" },
    { id: "doctor", label: "Run Doctor", shortcut: "⌘D" },
    { id: "openapi", label: "Export OpenAPI 3.1", shortcut: "⌘O" },
  ]
  return (
    <div className="relative inline-flex items-center gap-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 rounded-lg border border-line bg-well px-3 py-1.5 font-mono text-xs text-ink hover:border-signal-emerald"
      >
        <MoreHorizontal className="size-3.5 text-signal-emerald" />
        <span>Action: {lastAction}</span>
      </button>
      {open ? (
        <div className="absolute top-full left-0 z-20 mt-2 w-56 rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl">
          {actions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setLastAction(item.id)
                setOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 font-mono text-xs text-ink hover:bg-well"
            >
              <span>{item.label}</span>
              <span className="text-[10px] text-ink-muted">{item.shortcut}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Interactive modal dialog & side drawer triggers. */
export function DhOverlayPair() {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <DhRimButton onClick={() => setDialogOpen(true)} arrow={false}>
        Open Dialog
      </DhRimButton>
      <DhButton onClick={() => setDrawerOpen(true)}>
        <SlidersHorizontal className="size-3.5" />
        <span>Open Drawer</span>
      </DhButton>

      {dialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-line-strong bg-raised p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <h4 className="font-mono text-sm font-semibold text-ink">Confirm Graph Freeze</h4>
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="text-ink-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              Freezing validates all module boundaries, resolves singleton tokens in topological
              order, and seals the Application Graph before listening.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <DhRimButton onClick={() => setDialogOpen(false)} arrow={false}>
                Cancel
              </DhRimButton>
              <DhButton onClick={() => setDialogOpen(false)}>Freeze Graph</DhButton>
            </div>
          </div>
        </div>
      ) : null}

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-sm flex-col justify-between border-l border-line-strong bg-raised p-6 shadow-2xl">
            <div>
              <div className="flex items-center justify-between border-b border-line pb-4">
                <h4 className="font-mono text-sm font-semibold text-ink">Pipeline Settings</h4>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="text-ink-muted hover:text-ink"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="mt-5 flex flex-col gap-4 text-xs text-ink-subtle">
                <p>
                  Configure request pipeline stages, timeout budget, and header tenant resolver.
                </p>
                <div className="rounded-lg border border-line bg-well p-3 font-mono text-[11px]">
                  resolver: headerResolver(&quot;x-tenant-id&quot;)
                </div>
              </div>
            </div>
            <DhButton onClick={() => setDrawerOpen(false)}>Apply Changes</DhButton>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Notch bottom toolbar with search in-place (designs.here notch-toolbar). */
export function DhNotchToolbar({ onSearch }: { onSearch?: () => void }) {
  const [filter, setFilter] = useState("")
  const [showInput, setShowInput] = useState(false)
  return (
    <div className="inline-flex items-center gap-2 rounded-2xl border border-signal-emerald/35 bg-[#07130d] px-3 py-2 text-[#ecfdf5] shadow-xl">
      {showInput ? (
        <div className="flex items-center gap-2">
          <Search className="size-3.5 text-signal-emerald" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter modules..."
            className="w-40 bg-transparent font-mono text-xs text-[#ecfdf5] outline-none placeholder:text-[#84968c]"
          />
          <button
            type="button"
            onClick={() => {
              setFilter("")
              setShowInput(false)
            }}
            className="text-xs text-[#84968c] hover:text-white"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setShowInput(true)}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-xs hover:bg-white/10"
          >
            <Search className="size-3.5 text-signal-emerald" />
            <span>Filter</span>
          </button>
          <span className="h-4 w-px bg-white/15" />
          <button
            type="button"
            onClick={onSearch}
            className="flex items-center gap-2 rounded-lg px-2 py-1 font-mono text-xs hover:bg-white/10"
          >
            <span>Palette</span>
            <DhKeyChip keys={["⌘", "K"]} />
          </button>
        </>
      )}
    </div>
  )
}

/** Accessible Form Suite covering Toggle, Checkbox, Slider, RangeSlider, Select, OptionCards, TextField, InputAffix, FieldStates, Textarea. */
export function DhFormSuite() {
  const [strictMode, setStrictMode] = useState(true)
  const [aotEnabled, setAotEnabled] = useState(true)
  const [concurrency, setConcurrency] = useState(8)
  const [rangeLow, setRangeLow] = useState(20)
  const [adapter, setAdapter] = useState("postgres")
  const [transport, setTransport] = useState<"http" | "events" | "worker">("http")
  const [projectName, setProjectName] = useState("lattice-saas-api")
  const [notes, setNotes] = useState("ENABLE_STRICT_GRAPH=1\nOUTBOX_POLL_MS=25")

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-well p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-mono text-xs font-medium text-ink">Strict Graph Validation</p>
            <p className="text-[11px] text-ink-muted">Escalate doctor warnings in CI</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={strictMode}
            onClick={() => setStrictMode((v) => !v)}
            className="dh-toggle"
          >
            <span />
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 font-mono text-xs text-ink">
          <input
            type="checkbox"
            checked={aotEnabled}
            onChange={(e) => setAotEnabled(e.target.checked)}
            className="size-4 rounded border-line-strong accent-[#10b981]"
          />
          <span>Emit dist/aot.manifest.json during build</span>
        </label>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between font-mono text-xs">
            <span className="text-ink-subtle">Queue worker concurrency</span>
            <span className="text-signal-emerald">{concurrency}</span>
          </div>
          <input
            type="range"
            min={1}
            max={32}
            value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
            className="accent-[#10b981]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between font-mono text-xs">
            <span className="text-ink-subtle">Backoff floor (ms)</span>
            <span className="text-signal-emerald">{rangeLow}ms – 500ms</span>
          </div>
          <input
            type="range"
            min={5}
            max={250}
            value={rangeLow}
            onChange={(e) => setRangeLow(Number(e.target.value))}
            className="accent-[#10b981]"
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(["http", "events", "worker"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setTransport(mode)}
              className={cn(
                "rounded-lg border p-2.5 text-left font-mono text-xs transition-colors",
                transport === mode
                  ? "border-signal-emerald bg-signal-emerald/15 text-ink"
                  : "border-line bg-raised text-ink-muted hover:text-ink",
              )}
            >
              {mode.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-line bg-well p-4">
        <label className="flex flex-col gap-1 font-mono text-xs">
          <span className="text-ink-subtle">Project package name (valid state)</span>
          <div className="flex overflow-hidden rounded-lg border border-signal-emerald/50 bg-raised">
            <span className="border-r border-line bg-well px-2.5 py-2 text-ink-muted">npm/</span>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full bg-transparent px-3 py-2 text-ink outline-none"
            />
          </div>
        </label>

        <label className="flex flex-col gap-1 font-mono text-xs">
          <span className="text-ink-subtle">Primary persistence adapter</span>
          <select
            value={adapter}
            onChange={(e) => setAdapter(e.target.value)}
            className="rounded-lg border border-line bg-raised px-3 py-2 text-ink outline-none focus:border-signal-emerald"
          >
            <option value="postgres">latticejs-adapter-postgres</option>
            <option value="redis">latticejs-adapter-redis</option>
            <option value="nats">latticejs-adapter-nats (JetStream)</option>
            <option value="kafka">latticejs-adapter-kafka</option>
            <option value="sqs">latticejs-adapter-sqs</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 font-mono text-xs">
          <span className="text-ink-subtle">Runtime environment overrides</span>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="rounded-lg border border-line bg-raised p-2.5 text-ink outline-none focus:border-signal-emerald"
          />
        </label>
      </div>
    </div>
  )
}

/** Hover tooltip wrapper. */
export function DhTooltip({ tip, children }: { tip: string; children: ReactNode }) {
  const [show, setShow] = useState(false)
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
    >
      {children}
      {show ? (
        <span className="pointer-events-none absolute -top-9 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md border border-signal-emerald/40 bg-[#07130d] px-2.5 py-1 font-mono text-[11px] text-[#ecfdf5] shadow-lg">
          {tip}
        </span>
      ) : null}
    </span>
  )
}
