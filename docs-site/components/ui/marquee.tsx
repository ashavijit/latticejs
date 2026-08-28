import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * A slow, continuous horizontal scroll.
 *
 * The children are rendered twice and the track translates by exactly -50%, which is what
 * makes the loop seamless. Paused on hover and by `prefers-reduced-motion`.
 */
export function Marquee({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "group relative flex overflow-hidden",
        // Fades the strip into the canvas at both edges instead of cutting it.
        "[mask-image:linear-gradient(90deg,transparent,black_8%,black_92%,transparent)]",
        className,
      )}
    >
      <div className="flex w-max animate-marquee items-center group-hover:[animation-play-state:paused] motion-reduce:animate-none">
        <div aria-hidden={false} className="flex items-center">
          {children}
        </div>
        <div aria-hidden className="flex items-center">
          {children}
        </div>
      </div>
    </div>
  )
}
