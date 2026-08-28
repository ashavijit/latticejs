import { StatusPulse } from "@/components/ui/mono"
import { WindowFrame } from "@/components/ui/window-frame"
import { graphRows } from "@/lib/landing"
import { cn } from "@/lib/utils"

/**
 * The hero's product shot: a real `Application.inspect()` result, abbreviated.
 *
 * Showing the graph *is* the imagery for this framework — there is no lifestyle photo or
 * abstract gradient to fall back on, and there shouldn't be.
 */
export function GraphPanel({ className }: { className?: string }) {
  return (
    <WindowFrame
      title="application.graph.json"
      status="9 nodes · 0 issues"
      className={cn("animate-frame-in", className)}
      bodyClassName="p-5"
    >
      <ul className="flex flex-col gap-[6px] font-mono text-caption tracking-[-0.24px]">
        {graphRows.map((row, index) => (
          <li
            key={row.id}
            className="flex items-center gap-3"
            style={{ paddingLeft: row.indent * 16, animationDelay: `${120 + index * 45}ms` }}
          >
            <span className="flex w-3 shrink-0 items-center justify-center">
              {row.tone === undefined ? (
                // Drawn rather than typed: box-drawing characters are missing from most
                // webfont subsets and get substituted at full width. See lib/mdx.ts.
                <span
                  aria-hidden
                  className={
                    row.indent === 0
                      ? "size-[5px] bg-ink-faint"
                      : "h-px w-[7px] bg-ink-faint"
                  }
                />
              ) : (
                <StatusPulse tone={row.tone} />
              )}
            </span>

            <span className="truncate text-ink">{row.id}</span>

            {row.meta !== undefined ? (
              <span className="ml-auto shrink-0 pl-4 uppercase text-ink-muted">{row.meta}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </WindowFrame>
  )
}
