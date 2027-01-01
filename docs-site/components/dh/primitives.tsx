"use client"

import { CheckCircle2, Info, Sparkles, TriangleAlert, X } from "lucide-react"
import { type ButtonHTMLAttributes, type ReactNode, useState } from "react"
import { cn } from "@/lib/utils"

/** Solid emerald action button with tactile squeeze. */
export function DhButton({
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn("dh-btn", className)} {...props}>
      {children}
    </button>
  )
}

/** Glossy rim button whose trailing arrow nudges on hover. */
export function DhRimButton({
  children,
  className,
  arrow = true,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { arrow?: boolean }) {
  return (
    <button type="button" className={cn("dh-rim-btn", className)} {...props}>
      <span>{children}</span>
      {arrow ? (
        <svg
          className="dh-rim-arrow"
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 8h9.5M8.5 4l4 4-4 4" />
        </svg>
      ) : null}
    </button>
  )
}

/** Emerald dither-sweep button (designs.here dither-button pattern). */
export function DhDitherButton({
  children,
  quiet = false,
  arrow = true,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { quiet?: boolean; arrow?: boolean }) {
  return (
    <button
      type="button"
      data-quiet={quiet ? "true" : undefined}
      className={cn("dh-dbutton", className)}
      {...props}
    >
      <span>{children}</span>
      {arrow ? (
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 8h9.5M8.5 4l4 4-4 4" />
        </svg>
      ) : null}
    </button>
  )
}

/** Keycap shortcut chip (e.g. ⌘ K). */
export function DhKeyChip({ keys }: { keys: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {keys.map((key) => (
        <kbd key={key} className="dh-keychip">
          {key}
        </kbd>
      ))}
    </span>
  )
}

/** Clean refined pill badge with balanced spacing & high readability. */
export function DhBadge({
  children,
  tone = "emerald",
  className,
}: {
  children: ReactNode
  tone?: "emerald" | "pine" | "neutral" | "amber"
  className?: string
}) {
  const styles =
    tone === "emerald"
      ? "border-signal-emerald/30 bg-signal-emerald/12 text-signal-emerald shadow-[inset_0_1px_0_rgb(255_255_255_/_0.1)]"
      : tone === "pine"
        ? "border-metric-green/30 bg-metric-green/12 text-metric-green"
        : tone === "amber"
          ? "border-amber-400/35 bg-amber-400/10 text-amber-300"
          : "border-line-strong bg-well text-ink-subtle"

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-medium tracking-tight",
        styles,
        className,
      )}
    >
      {children}
    </span>
  )
}

/** Pulsing live status badge indicator. */
export function DhStatusDot({
  state = "live",
  label,
}: {
  state?: "live" | "waiting" | "down" | "off"
  label: string
}) {
  return (
    <span
      className="dh-status-dot rounded-full border border-line bg-well/80 px-2.5 py-1"
      data-state={state}
    >
      <i aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

/** Quiet single-line status notice with coloured pip. */
export function DhNotice({
  tone = "done",
  children,
}: {
  tone?: "done" | "warn" | "error"
  children: ReactNode
}) {
  const dot =
    tone === "done" ? "bg-signal-emerald" : tone === "warn" ? "bg-amber-400" : "bg-red-400"
  return (
    <div className="inline-flex items-center gap-2 rounded-lg border border-line bg-well px-3 py-1.5 font-mono text-xs text-ink-subtle">
      <span className={cn("size-2 rounded-full", dot)} aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}

/** Minimal ring spinner. */
export function DhSpinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-xs text-ink-muted">
      <span className="dh-spinner" aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </span>
  )
}

/** Five-by-five CSS dot-matrix thinking pattern. */
export function DhDotMatrix({ label = "Compiling graph" }: { label?: string }) {
  const cells = [
    { id: "m0", d: 0 },
    { id: "m1", d: 0.08 },
    { id: "m2", d: 0.16 },
    { id: "m3", d: 0.24 },
    { id: "m4", d: 0.32 },
    { id: "m5", d: 0.08 },
    { id: "m6", d: 0.16 },
    { id: "m7", d: 0.24 },
    { id: "m8", d: 0.32 },
    { id: "m9", d: 0.4 },
    { id: "m10", d: 0.16 },
    { id: "m11", d: 0.24 },
    { id: "m12", d: 0.32 },
    { id: "m13", d: 0.4 },
    { id: "m14", d: 0.48 },
    { id: "m15", d: 0.24 },
    { id: "m16", d: 0.32 },
    { id: "m17", d: 0.4 },
    { id: "m18", d: 0.48 },
    { id: "m19", d: 0.56 },
    { id: "m20", d: 0.32 },
    { id: "m21", d: 0.4 },
    { id: "m22", d: 0.48 },
    { id: "m23", d: 0.56 },
    { id: "m24", d: 0.64 },
  ]
  return (
    <div className="inline-flex items-center gap-3 rounded-lg border border-line bg-well px-3 py-2">
      <div className="dh-dot-matrix" aria-hidden="true">
        {cells.map((cell) => (
          <span key={cell.id} style={{ animationDelay: `${cell.d}s` }} />
        ))}
      </div>
      <span className="font-mono text-xs text-ink-subtle">{label}</span>
    </div>
  )
}

/** Geometric pixel loader matching crisp pixel accents. */
export function DhBoatLoader({ label = "Syncing nodes" }: { label?: string }) {
  return (
    <div className="inline-flex items-center gap-3 rounded-lg border border-line bg-well px-3.5 py-2">
      <div className="grid grid-cols-3 gap-0.5" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((idx) => (
          <span
            key={idx}
            className="size-1.5 rounded-[1px] bg-signal-emerald"
            style={{
              opacity: 0.3 + (idx % 3) * 0.25,
              animation: `viz-pulse 1.2s ease-in-out ${idx * 0.12}s infinite`,
            }}
          />
        ))}
      </div>
      <span className="font-mono text-xs text-ink-subtle">{label}</span>
    </div>
  )
}

/** Shimmering placeholder skeleton rows. */
export function DhSkeleton({ lines = 3 }: { lines?: number }) {
  const widths = ["78%", "94%", "62%", "85%"]
  const rows = Array.from({ length: lines }, (_, idx) => ({
    id: `row-${idx}`,
    width: widths[idx % widths.length],
  }))
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-raised p-4">
      <div className="dh-skeleton h-4 w-1/3" />
      {rows.map((row) => (
        <div key={row.id} className="dh-skeleton h-3" style={{ width: row.width }} />
      ))}
    </div>
  )
}

/** Labelled progress bar with percentage indicator. */
export function DhProgressBar({
  label,
  value,
  max = 100,
}: {
  label: string
  value: number
  max?: number
}) {
  const pct = Math.min(100, Math.max(0, Math.round((value / max) * 100)))
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between font-mono text-xs">
        <span className="text-ink-subtle">{label}</span>
        <span className="text-signal-emerald tabular-nums">{pct}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full border border-line bg-well">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#c2410c] to-[#fb923c] transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

/** Interactive oxidized-rust AI / runtime orb cycling idle -> listening -> thinking. */
export function DhAiOrb() {
  const [phase, setPhase] = useState<"idle" | "listening" | "thinking">("idle")
  const cycle = () =>
    setPhase((prev) => (prev === "idle" ? "listening" : prev === "listening" ? "thinking" : "idle"))

  return (
    <button
      type="button"
      onClick={cycle}
      className="group flex items-center gap-3 rounded-xl border border-line bg-raised px-4 py-2.5 text-left transition-colors hover:border-signal-emerald/50"
    >
      <span className="relative flex size-9 items-center justify-center">
        <span
          className={cn(
            "absolute inset-0 rounded-full bg-signal-emerald/30 blur-md transition-transform duration-500",
            phase === "thinking" ? "scale-125" : phase === "listening" ? "scale-110" : "scale-95",
          )}
        />
        <span
          className={cn(
            "relative size-6 rounded-full bg-gradient-to-tr from-[#9a3412] via-[#ea580c] to-[#fdba74] shadow-inner",
            phase === "thinking" ? "animate-spin" : "",
          )}
        />
      </span>
      <span className="flex flex-col">
        <span className="font-mono text-xs font-medium text-ink">Runtime Orb · {phase}</span>
        <span className="text-[11px] text-ink-muted">Click to cycle state</span>
      </span>
    </button>
  )
}

/** Avatar stack with initials and overflow counter. */
export function DhAvatarGroup({
  members,
}: {
  members: readonly { initials: string; name: string; live?: boolean }[]
}) {
  return (
    <div className="flex items-center">
      {members.map((member, index) => (
        <div
          key={member.name}
          title={member.name}
          className={cn(
            "relative flex size-8 items-center justify-center rounded-full border-2 border-canvas bg-raised font-mono text-[11px] font-medium text-ink",
            index > 0 ? "-ml-2.5" : "",
          )}
        >
          {member.initials}
          {member.live ? (
            <span className="absolute right-0 bottom-0 size-2 rounded-full border border-canvas bg-[#ea580c]" />
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** Empty state card with dithered rust header band. */
export function DhEmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string
  description: string
  actionLabel: string
  onAction?: () => void
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-raised">
      <div
        className="h-12 border-b border-line"
        style={{
          background:
            "radial-gradient(circle, rgb(234 88 12 / 0.35) 1px, transparent 1.2px) 0 0 / 6px 6px, linear-gradient(90deg, rgb(234 88 12 / 0.16), transparent)",
        }}
      />
      <div className="flex flex-col items-start gap-3 p-5">
        <Sparkles className="size-5 text-signal-emerald" aria-hidden="true" />
        <div>
          <h4 className="font-mono text-sm font-medium text-ink">{title}</h4>
          <p className="mt-1 text-xs text-ink-muted">{description}</p>
        </div>
        <DhButton onClick={onAction} className="h-8 px-3 text-xs">
          {actionLabel}
        </DhButton>
      </div>
    </div>
  )
}

/** Inline page banner alert with optional action button. */
export function DhAlert({
  title,
  body,
  tone = "emerald",
}: {
  title: string
  body: string
  tone?: "emerald" | "warn"
}) {
  const Icon = tone === "emerald" ? CheckCircle2 : TriangleAlert
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border p-4",
        tone === "emerald"
          ? "border-signal-emerald/35 bg-signal-emerald/8"
          : "border-amber-400/35 bg-amber-400/8",
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "emerald" ? "text-signal-emerald" : "text-amber-300",
        )}
      />
      <div className="min-w-0">
        <p className="font-mono text-xs font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-xs text-ink-muted">{body}</p>
      </div>
    </div>
  )
}

/** Interactive dismissible toast trigger card. */
export function DhToastDemo({
  message = "Graph verified: 0 cycles, 0 leaks",
}: {
  message?: string
}) {
  const [visible, setVisible] = useState(true)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <DhRimButton onClick={() => setVisible(true)} className="h-8 px-3 text-xs">
          Trigger Toast
        </DhRimButton>
      </div>
      {visible ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-signal-emerald/40 bg-well px-3.5 py-2.5 shadow-lg">
          <span className="flex items-center gap-2 font-mono text-xs text-ink">
            <Info className="size-3.5 text-signal-emerald" />
            {message}
          </span>
          <button
            type="button"
            onClick={() => setVisible(false)}
            aria-label="Dismiss toast"
            className="text-ink-muted hover:text-ink"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  )
}
