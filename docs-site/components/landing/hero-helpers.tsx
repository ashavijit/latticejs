"use client"

import { Check, Terminal } from "lucide-react"
import { useState } from "react"
import { Magnetic, NumberTicker, SplitFlap } from "@/components/kit/motion-primitives"
import { cn } from "@/lib/utils"

export { Magnetic, NumberTicker, SplitFlap }

export function TextShimerFallback() {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[11px] text-ink-subtle">
      <Check className="size-3 text-signal-emerald" />
      <span>Unscoped packages: latticejs · latticejs-core · latticejs-adapter-*</span>
    </span>
  )
}

export function QuickCliStrip() {
  const [idx, setIdx] = useState(0)
  const cmds = [
    "lattice dev --ui",
    "lattice doctor --strict",
    "lattice graph --format=mermaid",
    "lattice openapi --out openapi.json",
    "lattice asyncapi --out asyncapi.json",
    "lattice build --static",
  ]
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-well px-4 py-3 font-mono text-xs">
      <div className="flex items-center gap-2 text-ink">
        <Terminal className="size-3.5 text-signal-emerald" />
        <span>$ {cmds[idx]}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {cmds.map((cmd, i) => (
          <button
            key={cmd}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "rounded px-2 py-0.5 text-[10px]",
              i === idx ? "bg-signal-emerald text-dh-on-accent" : "bg-raised text-ink-muted",
            )}
          >
            #{i + 1}
          </button>
        ))}
      </div>
    </div>
  )
}
