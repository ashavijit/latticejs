"use client"

import { cn } from "@/lib/utils"

export type BackgroundVariant =
  | "dither-wave"
  | "grid-beams"
  | "aurora"
  | "dot-ripple"
  | "horizon-grid"
  | "contours"
  | "constellation"
  | "dither-field"
  | "halftone-drift"
  | "night-sky"
  | "eclipse"
  | "ridgelines"
  | "wind"
  | "silk"
  | "grain-glow"
  | "embers"
  | "dappled-light"

const VARIANT_META: Record<BackgroundVariant, { label: string; style: React.CSSProperties }> = {
  "dither-wave": {
    label: "Dither Wave",
    style: {
      background:
        "radial-gradient(circle, rgb(16 185 129 / 0.35) 1px, transparent 1.2px) 0 0 / 7px 7px, linear-gradient(160deg, #064e3b 0%, #059669 45%, #040706 90%)",
    },
  },
  "grid-beams": {
    label: "Grid Beams",
    style: {
      backgroundColor: "#040806",
      backgroundImage:
        "linear-gradient(to right, rgb(16 185 129 / 0.16) 1px, transparent 1px), linear-gradient(to bottom, rgb(16 185 129 / 0.16) 1px, transparent 1px), radial-gradient(circle at 30% 40%, rgb(52 211 153 / 0.28), transparent 60%)",
      backgroundSize: "24px 24px, 24px 24px, 100% 100%",
    },
  },
  aurora: {
    label: "Aurora",
    style: {
      background:
        "radial-gradient(ellipse 80% 55% at 25% 25%, rgb(16 185 129 / 0.45), transparent), radial-gradient(ellipse 70% 50% at 75% 70%, rgb(5 150 105 / 0.38), transparent), #030705",
    },
  },
  "dot-ripple": {
    label: "Dot Ripple",
    style: {
      backgroundColor: "#040906",
      backgroundImage:
        "radial-gradient(circle, rgb(52 211 153 / 0.42) 1.5px, transparent 1.6px), radial-gradient(circle at 50% 50%, rgb(16 185 129 / 0.22), transparent 65%)",
      backgroundSize: "14px 14px, 100% 100%",
    },
  },
  "horizon-grid": {
    label: "Horizon Grid",
    style: {
      background: "linear-gradient(180deg, #040706 0%, #064e3b 52%, #059669 54%, #030605 100%)",
    },
  },
  contours: {
    label: "Contours",
    style: {
      background:
        "repeating-radial-gradient(circle at 35% 45%, transparent 0, transparent 14px, rgb(16 185 129 / 0.2) 15px, transparent 16px), #050a07",
    },
  },
  constellation: {
    label: "Constellation",
    style: {
      background:
        "radial-gradient(circle at 22% 30%, #34d399 2px, transparent 3px), radial-gradient(circle at 64% 48%, #10b981 2px, transparent 3px), radial-gradient(circle at 78% 22%, #6ee7b7 1.5px, transparent 2.5px), radial-gradient(circle at 40% 76%, #34d399 2px, transparent 3px), #040706",
    },
  },
  "dither-field": {
    label: "Dither Field",
    style: {
      background:
        "conic-gradient(from 90deg at 2px 2px, #040806 90deg, rgb(16 185 129 / 0.22) 0) 0 0 / 8px 8px, linear-gradient(180deg, #064e3b, #040806)",
    },
  },
  "halftone-drift": {
    label: "Halftone Drift",
    style: {
      background:
        "radial-gradient(circle, rgb(110 231 183 / 0.35) 2.2px, transparent 2.4px) 0 0 / 12px 12px, #062118",
    },
  },
  "night-sky": {
    label: "Night Sky",
    style: {
      background:
        "radial-gradient(circle at 20% 25%, rgb(255 255 255 / 0.7) 1px, transparent 2px), radial-gradient(circle at 70% 18%, rgb(167 243 208 / 0.8) 1px, transparent 2px), radial-gradient(circle at 50% 80%, rgb(16 185 129 / 0.32), transparent 65%), #030605",
    },
  },
  eclipse: {
    label: "Eclipse",
    style: {
      background:
        "radial-gradient(circle at 50% 62%, #030605 34%, rgb(52 211 153 / 0.85) 36%, rgb(16 185 129 / 0.18) 54%, #030605 75%)",
    },
  },
  ridgelines: {
    label: "Ridgelines",
    style: {
      background:
        "repeating-linear-gradient(176deg, transparent 0 11px, rgb(16 185 129 / 0.22) 12px, transparent 13px), linear-gradient(180deg, #040706, #064e3b 95%)",
    },
  },
  wind: {
    label: "Wind",
    style: {
      background:
        "repeating-linear-gradient(12deg, transparent 0 14px, rgb(52 211 153 / 0.18) 15px, transparent 16px), #040806",
    },
  },
  silk: {
    label: "Silk",
    style: {
      background:
        "linear-gradient(125deg, #040706 12%, #065f46 38%, #040706 60%, #10b981 84%, #040706 100%)",
    },
  },
  "grain-glow": {
    label: "Grain Glow",
    style: {
      background:
        "radial-gradient(circle at 60% 40%, rgb(16 185 129 / 0.42), transparent 60%), url('/blocks/grid-hero-noise.png') 0 0 / 200px 200px, #040706",
    },
  },
  embers: {
    label: "Emerald Embers",
    style: {
      background:
        "radial-gradient(ellipse 85% 40% at 50% 100%, rgb(34 197 94 / 0.6), rgb(16 185 129 / 0.2) 55%, transparent), #040706",
    },
  },
  "dappled-light": {
    label: "Dappled Light",
    style: {
      background:
        "radial-gradient(ellipse 40% 40% at 28% 38%, rgb(110 231 183 / 0.28), transparent), radial-gradient(ellipse 45% 45% at 72% 62%, rgb(16 185 129 / 0.32), transparent), #05110b",
    },
  },
}

export const ALL_BACKGROUND_VARIANTS = Object.keys(VARIANT_META) as readonly BackgroundVariant[]

/** Reusable green shader/pattern surface tile from the 17 designs.here backgrounds. */
export function DhBackgroundSurface({
  variant,
  className,
  children,
}: {
  variant: BackgroundVariant
  className?: string
  children?: React.ReactNode
}) {
  const meta = VARIANT_META[variant]
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border border-line text-[#ecfdf5]",
        className,
      )}
      style={meta.style}
    >
      {children ?? (
        <div className="flex h-full min-h-24 items-end p-3">
          <span className="rounded bg-black/55 px-2 py-0.5 font-mono text-[11px] backdrop-blur-xs">
            {meta.label}
          </span>
        </div>
      )}
    </div>
  )
}
