import { Fragment } from "react"
import { cn } from "@/lib/utils"

/**
 * Renders the one piece of markdown that data-driven copy actually needs: inline code.
 *
 * Content declared in `lib/*.ts` is plain text, so backticks in it would otherwise print
 * literally. Rather than teach every card to handle that — or ban backticks from copy that
 * genuinely names symbols — the split happens once, here.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`]+`)/g)

  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
          <code
            // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and static.
            key={index}
            className={cn(
              "rounded-[3px] bg-[var(--chip)] px-[5px] py-px",
              "font-mono text-[0.875em] text-ink",
            )}
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and static.
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </span>
  )
}
