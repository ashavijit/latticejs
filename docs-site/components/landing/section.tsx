import type { ReactNode } from "react"
import { Eyebrow } from "@/components/ui/mono"
import { Reveal } from "@/components/ui/reveal"
import { cn } from "@/lib/utils"

/**
 * The landing page's section rhythm, in one place.
 *
 * Every band on the page — heading, spacing, reveal — comes through here, which is what
 * keeps the 96px vertical rhythm consistent without any section restating it.
 */
export function Section({
  eyebrow,
  title,
  lede,
  children,
  className,
  pulse,
}: {
  eyebrow: string
  title?: ReactNode
  lede?: ReactNode
  children: ReactNode
  className?: string
  pulse?: boolean
}) {
  return (
    <section className={cn("dh-ruled-band", className)}>
      <div className="dh-ruled-inner py-16 sm:py-20">
        <Reveal className="flex flex-col gap-4">
          <Eyebrow pulse={pulse}>{eyebrow}</Eyebrow>

          {title !== undefined ? (
            <h2 className="max-w-3xl text-heading font-normal tracking-[-1.12px] text-ink">
              {title}
            </h2>
          ) : null}

          {lede !== undefined ? <p className="max-w-2xl text-body text-ink-muted">{lede}</p> : null}
        </Reveal>

        <div className="mt-12">{children}</div>
      </div>
    </section>
  )
}
