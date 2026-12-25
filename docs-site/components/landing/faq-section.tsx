"use client"

import { ChevronDown } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useState } from "react"
import { DhSegmentedControl } from "@/components/dh/controls"
import { SPRING_PRESS } from "@/lib/ease"
import { cn } from "@/lib/utils"

const FAQS = [
  {
    id: "graph-ir",
    category: "Architecture",
    q: "Why center the framework around an Application Graph instead of runtime reflection?",
    a: "Scattered decorator metadata couples tooling directly to executing code. By lowering modules, routes, DTOs, events, queues, and workflows into a deterministic JSON graph, static AST analysis, OpenAPI 3.1, AsyncAPI 3.0, doctor rules, and runtime wiring share one single source of truth.",
  },
  {
    id: "zero-deps",
    category: "Architecture",
    q: "Why does latticejs-core enforce zero runtime dependencies?",
    a: "Every app, CLI run, test suite, and adapter loads core. Keeping core dependency-free guarantees sub-30ms cold starts and ensures no transitive dependency bloats user installs.",
  },
  {
    id: "five-scopes",
    category: "DI & Safety",
    q: "How does LatticeJS catch scope widening bugs before traffic arrives?",
    a: "Bootstrap graph validation checks isScopeCompatible(consumerScope, dependencyScope) across Singleton, Transient, Request, Scoped, and Tenant scopes, failing immediately with both offending token names.",
  },
  {
    id: "static-aot",
    category: "Tooling",
    q: "How does lattice build --static avoid touching production databases in CI?",
    a: "analyzeProject() extracts modules, providers, contracts, routes, events, and workflows directly from TypeScript ASTs without executing constructors or connecting adapters.",
  },
] as const

export function DhFaqInteractive() {
  const [cat, setCat] = useState<string>("All")
  const [openId, setOpenId] = useState<string>(FAQS[0]?.id ?? "")

  const filtered = FAQS.filter((item) => cat === "All" || item.category === cat)

  return (
    <section className="dh-ruled-band">
      <div className="dh-ruled-inner flex flex-col gap-8 py-14 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="eyebrow">Architecture FAQ</span>
            <h2 className="mt-2 text-3xl font-medium tracking-tight text-ink">
              Questions engineers ask <span className="font-pixel text-signal-emerald">first</span>.
            </h2>
          </div>
          <DhSegmentedControl
            value={cat}
            onChange={setCat}
            options={[
              { id: "All", label: "All" },
              { id: "Architecture", label: "Architecture" },
              { id: "DI & Safety", label: "DI & Safety" },
              { id: "Tooling", label: "Tooling" },
            ]}
          />
        </div>

        <div className="grid gap-3">
          {filtered.map((item) => {
            const isOpen = openId === item.id
            return (
              <div key={item.id} className="overflow-hidden rounded-2xl border border-line bg-well">
                <button
                  type="button"
                  onClick={() => setOpenId(isOpen ? "" : item.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                >
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-signal-emerald">
                      {item.category}
                    </span>
                    <p className="mt-1 font-mono text-sm font-medium text-ink">{item.q}</p>
                  </div>
                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 text-signal-emerald transition-transform",
                      isOpen ? "rotate-180" : "",
                    )}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen ? (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={SPRING_PRESS}
                      className="border-t border-line bg-raised/50 px-5 py-4 text-sm leading-relaxed text-ink-muted"
                    >
                      {item.a}
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
