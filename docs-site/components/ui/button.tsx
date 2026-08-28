import Link from "next/link"
import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { cn } from "@/lib/utils"

export type ButtonVariant = "solid" | "light" | "ghost"

const VARIANTS: Record<ButtonVariant, string> = {
  // Neutral dark fill — the primary action inside a dark surface.
  solid: "bg-raised text-ink rounded-[3px] hover:bg-line-strong",
  // The one bright fill in the system; appears once per view at most.
  light: "bg-panel text-panel-ink rounded-[3px] hover:bg-panel",
  // Typographic button: a border and nothing else, ever.
  ghost:
    "bg-transparent text-ink border border-line-strong rounded-none hover:border-ink hover:text-ink",
}

interface BaseProps {
  variant?: ButtonVariant
  children: ReactNode
  className?: string
  /** Rendered after the label — an arrow or status mark, never a decorative flourish. */
  trailing?: ReactNode
  leading?: ReactNode
}

type ButtonProps = BaseProps & { href?: undefined } & ComponentPropsWithoutRef<"button">
type LinkProps = BaseProps & { href: string } & Omit<ComponentPropsWithoutRef<"a">, "href">

/**
 * The system's only button.
 *
 * Renders an anchor when given `href` (internal routes go through `next/link`) and a
 * `button` otherwise, so callers never reach for a second component to get a link that
 * looks like an action.
 */
export function Button(props: ButtonProps | LinkProps) {
  const { variant = "solid", children, className, trailing, leading, ...rest } = props

  const classes = cn(
    "inline-flex items-center justify-center gap-2 h-10 px-[14px]",
    "text-body-sm font-normal whitespace-nowrap select-none",
    VARIANTS[variant],
    className,
  )

  const content = (
    <>
      {leading}
      {children}
      {trailing}
    </>
  )

  if (typeof props.href === "string") {
    const { href, ...anchorProps } = rest as ComponentPropsWithoutRef<"a">
    const external = props.href.startsWith("http")

    return external ? (
      <a
        {...anchorProps}
        href={props.href}
        className={classes}
        target="_blank"
        rel="noreferrer noopener"
      >
        {content}
      </a>
    ) : (
      <Link {...anchorProps} href={props.href} className={classes}>
        {content}
      </Link>
    )
  }

  return (
    <button {...(rest as ComponentPropsWithoutRef<"button">)} className={classes}>
      {content}
    </button>
  )
}
