import type { ReactNode } from "react"
import { StatusPulse } from "@/components/ui/mono"
import { cn } from "@/lib/utils"

/**
 * A macOS-style panel: traffic lights, a monospaced title, and a status mark.
 *
 * Used for the hero dashboard and for code samples alike — showing the product *is* the
 * imagery in this system, so the same chrome serves both rather than each growing its own.
 */
export function WindowFrame({
  title,
  children,
  status,
  className,
  bodyClassName,
}: {
  title: string
  children: ReactNode
  /** Right-aligned monospaced status text, paired with a live pulse. */
  status?: string
  className?: string
  bodyClassName?: string
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-[10px] border border-line bg-well",
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span aria-hidden className="flex gap-[6px]">
          <span className="size-[10px] rounded-full bg-line-strong" />
          <span className="size-[10px] rounded-full bg-line-strong/70" />
          <span className="size-[10px] rounded-full bg-line-strong/40" />
        </span>

        <span className="font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle">
          {title}
        </span>

        {status !== undefined ? (
          <span className="ml-auto flex items-center gap-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-muted">
            <StatusPulse />
            {status}
          </span>
        ) : null}
      </div>

      <div className={bodyClassName}>{children}</div>
    </div>
  )
}
