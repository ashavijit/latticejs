import Link from "next/link"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export type CardVariant = "panel" | "outline" | "wash" | "aurora" | "aurora-dusk"

const VARIANTS: Record<CardVariant, string> = {
  // The signature figure/ground move: the panel lands in maximum contrast to the canvas.
  panel: "grain bg-panel text-panel-ink",
  // The card is implied by its hairline, not by a fill.
  outline: "border border-line text-ink hover:border-line-strong",
  // Hairline plus a grainy warm bloom; themed, so it works on either canvas.
  wash: "noise-card border border-line text-ink hover:border-line-strong",
  // Gradient washes; always dark, so their foreground is fixed rather than themed.
  aurora: "aurora text-bone",
  "aurora-dusk": "aurora-dusk text-bone",
}

interface CardProps {
  variant?: CardVariant
  children: ReactNode
  className?: string
  /** Turns the whole card into a link without a second component. */
  href?: string
}

/** Panels across the site — light features, dark feature tiles, doc index entries. */
export function Card({ variant = "outline", children, className, href }: CardProps) {
  const classes = cn(
    "rounded-[10px] p-6",
    VARIANTS[variant],
    href !== undefined && "block",
    className,
  )

  if (href === undefined) return <div className={classes}>{children}</div>

  return (
    <Link href={href} className={cn(classes, "group")}>
      {children}
    </Link>
  )
}
