"use client"

import {
  ArrowUp,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  File,
  Folder,
  FolderOpen,
  Share2,
  ThumbsUp,
} from "lucide-react"
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useScroll,
  useSpring,
} from "motion/react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { SPRING_BOUNCE, SPRING_LAYOUT, SPRING_MOUSE, SPRING_PRESS } from "@/lib/ease"
import { cn } from "@/lib/utils"

/** Mechanical Split-Flap display tile board adapted from starc007/ui-components. */
export function SplitFlap({
  value,
  length,
  className,
}: {
  value: string
  length?: number
  className?: string
}) {
  const normalized = (length ? value.padEnd(length, " ").slice(0, length) : value).toUpperCase()

  const tiles = normalized.split("").map((char, pos) => ({ id: `t-${pos}`, char }))

  return (
    <div
      aria-label={value}
      className={cn("inline-flex flex-wrap items-center gap-1 font-code", className)}
    >
      {tiles.map((tile, delayIdx) => (
        <motion.span
          key={`${tile.id}-${tile.char}`}
          initial={{ rotateX: -75, opacity: 0.5 }}
          animate={{ rotateX: 0, opacity: 1 }}
          transition={{ duration: 0.22, delay: delayIdx * 0.025 }}
          className="relative inline-flex h-8 w-6 items-center justify-center overflow-hidden rounded border border-signal-emerald/35 bg-[#06110c] text-xs font-semibold text-[#6ee7b7] shadow-inner"
        >
          <span>{tile.char === " " ? "\u00A0" : tile.char}</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-black/55"
          />
        </motion.span>
      ))}
    </div>
  )
}

/** Smooth counting animated number ticker. */
export function NumberTicker({
  value,
  suffix = "",
  decimals = 0,
  className,
}: {
  value: number
  suffix?: string
  decimals?: number
  className?: string
}) {
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    let raf = 0
    const duration = 650
    const start = performance.now()
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - (1 - progress) ** 3
      setDisplay(value * eased)
      if (progress < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])

  return (
    <span className={cn("tabular-nums", className)}>
      {display.toFixed(decimals)}
      {suffix}
    </span>
  )
}

/** Interactive glyph scramble headline text (re-scrambles on hover/click). */
export function TextScramble({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text)
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/+-*"

  const trigger = () => {
    let frame = 0
    const id = window.setInterval(() => {
      frame += 1
      const next = text
        .split("")
        .map((c, idx) => {
          if (c === " ") return " "
          if (idx < frame) return c
          return chars[(frame + idx * 7) % chars.length] ?? c
        })
        .join("")
      setShown(next)
      if (frame >= text.length) window.clearInterval(id)
    }, 24)
  }

  return (
    <button
      type="button"
      onMouseEnter={trigger}
      onClick={trigger}
      className={cn("cursor-pointer text-left font-mono", className)}
      title="Hover or click to replay scramble"
    >
      {shown}
    </button>
  )
}

/** Emerald shimmering gradient text banner. */
export function TextShimmer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "bg-gradient-to-r from-ink via-signal-emerald to-ink bg-[length:200%_100%] bg-clip-text text-transparent",
        className,
      )}
      style={{ animation: "viz-pulse 3s ease-in-out infinite" }}
    >
      {children}
    </span>
  )
}

/** Staggered character/word wave reveal. */
export function WaveReveal({ text, className }: { text: string; className?: string }) {
  const words = text.split(" ").map((word, pos) => ({ id: `w-${pos}-${word}`, word }))
  return (
    <span className={cn("inline-flex flex-wrap gap-x-1.5", className)}>
      {words.map((item, delayIdx) => (
        <motion.span
          key={item.id}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.35, delay: delayIdx * 0.04 }}
        >
          {item.word}
        </motion.span>
      ))}
    </span>
  )
}

/** Cursor-following 3D TiltCard with emerald glare spotlight (starc007/ui-components). */
export function TiltCard({
  children,
  max = 10,
  className,
}: {
  children: ReactNode
  max?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const rx = useMotionValue(0)
  const ry = useMotionValue(0)
  const gx = useMotionValue(50)
  const gy = useMotionValue(50)
  const srx = useSpring(rx, SPRING_MOUSE)
  const sry = useSpring(ry, SPRING_MOUSE)

  const transform = useMotionTemplate`perspective(900px) rotateX(${srx}deg) rotateY(${sry}deg)`
  const glareBg = useMotionTemplate`radial-gradient(circle at ${gx}% ${gy}%, rgba(16,185,129,0.22), transparent 55%)`

  return (
    <motion.div
      ref={ref}
      onMouseMove={(e) => {
        const el = ref.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const px = (e.clientX - rect.left) / rect.width
        const py = (e.clientY - rect.top) / rect.height
        ry.set((px - 0.5) * max)
        rx.set((0.5 - py) * max)
        gx.set(px * 100)
        gy.set(py * 100)
      }}
      onMouseLeave={() => {
        rx.set(0)
        ry.set(0)
      }}
      style={{ transform, transformStyle: "preserve-3d" }}
      className={cn(
        "relative overflow-hidden rounded-2xl border border-line bg-well will-change-transform",
        className,
      )}
    >
      {children}
      <motion.div
        aria-hidden="true"
        style={{ background: glareBg }}
        className="pointer-events-none absolute inset-0"
      />
    </motion.div>
  )
}

/** Magnetic pointer-pull wrapper for buttons & pills. */
export function Magnetic({ children, strength = 10 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const sx = useSpring(x, SPRING_MOUSE)
  const sy = useSpring(y, SPRING_MOUSE)

  return (
    <motion.div
      ref={ref}
      onMouseMove={(e) => {
        const rect = ref.current?.getBoundingClientRect()
        if (!rect) return
        x.set(((e.clientX - rect.left) / rect.width - 0.5) * strength)
        y.set(((e.clientY - rect.top) / rect.height - 0.5) * strength)
      }}
      onMouseLeave={() => {
        x.set(0)
        y.set(0)
      }}
      style={{ x: sx, y: sy }}
      className="inline-flex"
    >
      {children}
    </motion.div>
  )
}

/** Fixed top scroll progress hairline + back-to-top emerald button. */
export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, { stiffness: 280, damping: 32, restDelta: 0.001 })

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX, transformOrigin: "0% 50%" }}
      className="fixed top-0 right-0 left-0 z-50 h-[2px] bg-gradient-to-r from-[#059669] via-[#10b981] to-[#6ee7b7]"
    />
  )
}

export function BackToTopButton() {
  return (
    <motion.button
      type="button"
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.94 }}
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-well px-3 py-1.5 font-mono text-xs text-ink-muted hover:border-signal-emerald hover:text-ink"
    >
      <ArrowUp className="size-3.5 text-signal-emerald" />
      <span>Top</span>
    </motion.button>
  )
}

/** Spring-animated Dynamic Island widget (starc007/ui-components). */
export function DynamicIslandWidget() {
  const [expanded, setExpanded] = useState(false)
  return (
    <motion.button
      type="button"
      layout
      transition={SPRING_PRESS}
      onClick={() => setExpanded((e) => !e)}
      className="flex flex-col items-start overflow-hidden rounded-[26px] border border-signal-emerald/45 bg-[#05120c] px-4 py-2.5 text-left text-[#ecfdf5] shadow-xl"
    >
      <div className="flex w-full items-center justify-between gap-4">
        <span className="flex items-center gap-2 font-mono text-xs font-medium">
          <span className="size-2 rounded-full bg-[#22c55e]" />
          <span>lattice ui :4100</span>
        </span>
        <span className="font-mono text-[10px] text-[#6ee7b7]">
          {expanded ? "collapse" : "inspect"}
        </span>
      </div>
      <AnimatePresence>
        {expanded ? (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-2.5 grid w-full grid-cols-3 gap-2 border-t border-white/10 pt-2.5 font-mono text-[11px]"
          >
            <div>
              <span className="text-[#84968c]">Nodes</span>
              <p className="text-[#ecfdf5]">42</p>
            </div>
            <div>
              <span className="text-[#84968c]">Warnings</span>
              <p className="text-[#34d399]">0</p>
            </div>
            <div>
              <span className="text-[#84968c]">Cold Start</span>
              <p className="text-[#ecfdf5]">27.6ms</p>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.button>
  )
}

/** Floating Dock quick-navigation bar (adapted from starc007 dock + designs.here dock). */
export function DockBar({
  items,
  activeId,
  onSelect,
}: {
  items: readonly { id: string; label: string; icon: ReactNode }[]
  activeId: string
  onSelect: (id: string) => void
}) {
  const pillId = useId()
  return (
    <div className="inline-flex items-end gap-1.5 rounded-full border border-line-strong bg-well/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <motion.button
            key={item.id}
            type="button"
            whileHover={{ y: -4, scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            onClick={() => onSelect(item.id)}
            title={item.label}
            className={cn(
              "relative flex size-10 items-center justify-center rounded-full font-mono text-xs transition-colors",
              active ? "text-dh-on-accent" : "text-ink-subtle hover:text-ink",
            )}
          >
            {active ? (
              <motion.span
                layoutId={pillId}
                transition={SPRING_LAYOUT}
                className="absolute inset-0 rounded-full bg-signal-emerald"
              />
            ) : null}
            <span className="relative z-10">{item.icon}</span>
          </motion.button>
        )
      })}
    </div>
  )
}

/** Morphing Tabs & Morphing Search Filter Chips (starc007/ui-components). */
export function MorphingTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: readonly string[]
  active: string
  onChange: (tab: string) => void
}) {
  const id = useId()
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl border border-line bg-well p-1">
      {tabs.map((tab) => {
        const isCurrent = tab === active
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onChange(tab)}
            className={cn(
              "relative rounded-lg px-3 py-1.5 font-mono text-xs transition-colors",
              isCurrent ? "text-dh-on-accent font-medium" : "text-ink-muted hover:text-ink",
            )}
          >
            {isCurrent ? (
              <motion.span
                layoutId={id}
                transition={SPRING_LAYOUT}
                className="absolute inset-0 rounded-lg bg-signal-emerald"
              />
            ) : null}
            <span className="relative z-10">{tab}</span>
          </button>
        )
      })}
    </div>
  )
}

export function MorphingSearchChips({
  chips,
  selected,
  onToggle,
}: {
  chips: readonly string[]
  selected: string
  onToggle: (chip: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => {
        const active = chip === selected
        return (
          <motion.button
            key={chip}
            type="button"
            layout
            whileTap={{ scale: 0.95 }}
            onClick={() => onToggle(chip)}
            className={cn(
              "rounded-full border px-3 py-1 font-mono text-xs transition-colors",
              active
                ? "border-signal-emerald bg-signal-emerald/15 text-signal-emerald"
                : "border-line bg-well text-ink-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {chip}
          </motion.button>
        )
      })}
    </div>
  )
}

/** Interactive swipeable card stack deck. */
export function SwipeDeck({
  cards,
}: {
  cards: readonly { id: string; title: string; subtitle: string; body: string }[]
}) {
  const [index, setIndex] = useState(0)
  const card = cards[index % cards.length]
  if (!card) return null

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-well p-5">
      <div className="flex items-center justify-between font-mono text-xs text-ink-muted">
        <span>
          Swipe / Cycle Card ({(index % cards.length) + 1}/{cards.length})
        </span>
        <button
          type="button"
          onClick={() => setIndex((i) => i + 1)}
          className="rounded border border-line px-2.5 py-1 text-signal-emerald hover:border-signal-emerald"
        >
          Next card →
        </button>
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={card.id}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -16 }}
          transition={SPRING_PRESS}
          className="rounded-xl border border-signal-emerald/35 bg-raised p-4"
        >
          <span className="font-mono text-[10px] uppercase tracking-wider text-signal-emerald">
            {card.subtitle}
          </span>
          <h4 className="mt-1 font-mono text-sm font-semibold text-ink">{card.title}</h4>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{card.body}</p>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

/** Interactive Folder Stack & Hierarchical File Tree (starc007/ui-components). */
export interface TreeNodeData {
  readonly id: string
  readonly name: string
  readonly note?: string
  readonly children?: readonly TreeNodeData[]
}

export function FileTreeExplorer({
  nodes,
  title = "docs/ folder tree",
}: {
  nodes: readonly TreeNodeData[]
  title?: string
}) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({
    "getting-started": true,
    packages: true,
    adapters: true,
  })
  const [selectedId, setSelectedId] = useState<string>("quickstart.md")

  const toggle = (id: string) => setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }))

  const renderNode = (node: TreeNodeData, depth = 0) => {
    const isFolder = Boolean(node.children?.length)
    const isOpen = Boolean(openIds[node.id])
    const isSelected = selectedId === node.id

    return (
      <div key={node.id}>
        <button
          type="button"
          onClick={() => {
            if (isFolder) toggle(node.id)
            setSelectedId(node.id)
          }}
          style={{ paddingLeft: `${depth * 16 + 10}px` }}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg py-1.5 pr-3 text-left font-mono text-xs transition-colors",
            isSelected
              ? "bg-signal-emerald/15 text-signal-emerald"
              : "text-ink-subtle hover:bg-raised hover:text-ink",
          )}
        >
          {isFolder ? (
            <>
              <ChevronRight
                className={cn("size-3.5 shrink-0 transition-transform", isOpen ? "rotate-90" : "")}
              />
              {isOpen ? (
                <FolderOpen className="size-3.5 shrink-0 text-signal-emerald" />
              ) : (
                <Folder className="size-3.5 shrink-0 text-signal-emerald" />
              )}
            </>
          ) : (
            <>
              <span className="w-3.5" />
              <File className="size-3.5 shrink-0 text-ink-muted" />
            </>
          )}
          <span className="truncate">{node.name}</span>
          {node.note ? (
            <span className="ml-auto truncate text-[10px] text-ink-faint">{node.note}</span>
          ) : null}
        </button>

        {isFolder && isOpen ? (
          <div>{node.children?.map((child) => renderNode(child, depth + 1))}</div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="rounded-2xl border border-line bg-well p-4">
      <div className="mb-2 flex items-center justify-between border-b border-line pb-2.5">
        <span className="font-mono text-xs font-semibold text-ink">{title}</span>
        <span className="font-mono text-[10px] text-signal-emerald">{selectedId}</span>
      </div>
      <div className="flex flex-col gap-0.5">{nodes.map((node) => renderNode(node, 0))}</div>
    </div>
  )
}

/** Expandable ProjectFolder pill/card preview. */
export function ProjectFolderCard({
  name,
  count,
  tags,
}: {
  name: string
  count: string
  tags: readonly string[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <motion.button
      type="button"
      whileHover={{ y: -2 }}
      onClick={() => setOpen((o) => !o)}
      className="flex w-full flex-col rounded-2xl border border-line bg-well p-4 text-left transition-colors hover:border-signal-emerald/50"
    >
      <div className="flex items-center justify-between">
        <FolderOpen className="size-5 text-signal-emerald" />
        <span className="font-mono text-[11px] text-ink-muted">{count}</span>
      </div>
      <p className="mt-3 font-mono text-sm font-medium text-ink">{name}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {(open ? tags : tags.slice(0, 2)).map((tag) => (
          <span
            key={tag}
            className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-muted"
          >
            {tag}
          </span>
        ))}
      </div>
    </motion.button>
  )
}

/** Tactile micro-interactions: CopyButton, TaskCheck, UpvoteButton, ShareButton, NotificationBell, FeedbackWidget, BeforeAfterSlider. */
export function KitCopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1600)
      }}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 font-mono text-xs text-ink hover:border-signal-emerald"
    >
      {copied ? <Check className="size-3.5 text-signal-emerald" /> : <Copy className="size-3.5" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </motion.button>
  )
}

export function KitTaskCheck({ label }: { label: string }) {
  const [done, setDone] = useState(true)
  return (
    <button
      type="button"
      onClick={() => setDone((d) => !d)}
      className="flex items-center gap-2.5 font-mono text-xs text-ink"
    >
      <motion.span
        animate={{ scale: done ? [1, 1.15, 1] : 1 }}
        transition={SPRING_BOUNCE}
        className={cn(
          "flex size-5 items-center justify-center rounded border",
          done
            ? "border-signal-emerald bg-signal-emerald text-dh-on-accent"
            : "border-line-strong bg-well",
        )}
      >
        {done ? <Check className="size-3.5" /> : null}
      </motion.span>
      <span className={done ? "text-ink-muted line-through" : "text-ink"}>{label}</span>
    </button>
  )
}

export function KitUpvoteButton({ initial = 42 }: { initial?: number }) {
  const [voted, setVoted] = useState(false)
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.93 }}
      onClick={() => setVoted((v) => !v)}
      className={cn(
        "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs",
        voted
          ? "border-signal-emerald bg-signal-emerald/15 text-signal-emerald"
          : "border-line bg-well text-ink-subtle hover:border-line-strong",
      )}
    >
      <ThumbsUp className="size-3.5" />
      <span className="tabular-nums">{initial + (voted ? 1 : 0)}</span>
    </motion.button>
  )
}

export function KitShareButton({ url }: { url: string }) {
  const [shared, setShared] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(url)
        setShared(true)
        window.setTimeout(() => setShared(false), 1600)
      }}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-well px-3 py-1.5 font-mono text-xs text-ink-subtle hover:border-signal-emerald hover:text-ink"
    >
      <Share2 className="size-3.5 text-signal-emerald" />
      <span>{shared ? "Link copied" : "Share"}</span>
    </button>
  )
}

export function KitNotificationBell() {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-lg border border-line bg-well p-2 text-ink hover:border-signal-emerald"
        aria-label="Toggle release alerts"
      >
        <Bell className="size-4" />
        <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-signal-emerald" />
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-20 mt-2 w-64 rounded-xl border border-line-strong bg-raised p-3 text-xs shadow-xl">
          <p className="font-mono font-medium text-ink">v0.1.0 docs deployed</p>
          <p className="mt-1 text-ink-muted">
            Live on latticejs.avijits.in via Cloudflare Workers.
          </p>
        </div>
      ) : null}
    </div>
  )
}

export function KitFeedbackWidget() {
  const [choice, setChoice] = useState<string | null>(null)
  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-well px-3 py-2 font-mono text-xs">
      <span className="text-ink-muted">Helpful page?</span>
      {(["Yes", "Somewhat", "Needs detail"] as const).map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => setChoice(opt)}
          className={cn(
            "rounded px-2 py-0.5 transition-colors",
            choice === opt
              ? "bg-signal-emerald text-dh-on-accent"
              : "bg-raised text-ink-subtle hover:text-ink",
          )}
        >
          {opt}
        </button>
      ))}
    </div>
  )
}

export function BouncyAccordion({
  items,
}: {
  items: readonly { id: string; q: string; a: string }[]
}) {
  const [openId, setOpenId] = useState<string>(items[0]?.id ?? "")
  return (
    <div className="flex flex-col gap-2">
      {items.map((item) => {
        const open = openId === item.id
        return (
          <div key={item.id} className="overflow-hidden rounded-xl border border-line bg-well">
            <button
              type="button"
              onClick={() => setOpenId(open ? "" : item.id)}
              className="flex w-full items-center justify-between px-4 py-3 text-left font-mono text-xs font-medium text-ink"
            >
              <span>{item.q}</span>
              <ChevronDown
                className={cn(
                  "size-4 text-signal-emerald transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  open ? "rotate-180" : "",
                )}
              />
            </button>
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
              aria-hidden={!open}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="border-t border-line px-4 py-3 text-xs leading-relaxed text-ink-muted">
                  {item.a}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
