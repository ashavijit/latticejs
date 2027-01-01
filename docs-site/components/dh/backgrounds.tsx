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

const VARIANT_LABELS: Record<BackgroundVariant, string> = {
  "dither-wave": "Dither Wave",
  "grid-beams": "Grid Beams",
  aurora: "Aurora",
  "dot-ripple": "Dot Ripple",
  "horizon-grid": "Horizon Grid",
  contours: "Contours",
  constellation: "Constellation",
  "dither-field": "Dither Field",
  "halftone-drift": "Halftone Drift",
  "night-sky": "Night Sky",
  eclipse: "Eclipse",
  ridgelines: "Ridgelines",
  wind: "Wind",
  silk: "Silk",
  "grain-glow": "Grain Glow",
  embers: "Rust Embers",
  "dappled-light": "Dappled Light",
}

export const ALL_BACKGROUND_VARIANTS = Object.keys(VARIANT_LABELS) as readonly BackgroundVariant[]

/** Reusable oxidized rust shader/pattern surface supporting both dark and light modes. */
export function DhBackgroundSurface({
  variant,
  className,
  children,
}: {
  variant: BackgroundVariant
  className?: string
  children?: React.ReactNode
}) {
  const label = VARIANT_LABELS[variant]
  return (
    <div
      data-variant={variant}
      className={cn(
        "dh-surface relative overflow-hidden rounded-xl border border-line text-ink",
        className,
      )}
    >
      {children ?? (
        <div className="flex h-full min-h-24 items-end p-3">
          <span className="rounded border border-line bg-raised/85 px-2 py-0.5 font-mono text-[11px] text-ink backdrop-blur-xs">
            {label}
          </span>
        </div>
      )}
    </div>
  )
}
