"use client"

import { AlertTriangle, Play, RotateCcw, ShieldCheck } from "lucide-react"
import { useState } from "react"
import { DhCodeDiff } from "@/components/dh/blocks"
import { DhSegmentedControl } from "@/components/dh/controls"
import { DhBadge } from "@/components/dh/primitives"
import { FileTreeExplorer, type TreeNodeData } from "@/components/kit/motion-primitives"
import { cn } from "@/lib/utils"

const LIFECYCLE_RESOURCES = [
  { name: "EnvConfigLoader", role: "Layered config + secrets", hook: "onModuleInit" },
  { name: "PostgresDatabase", role: "Pool & savepoint driver", hook: "onModuleReady" },
  { name: "RedisCacheAdapter", role: "RESP connection & tags", hook: "onModuleReady" },
  { name: "HttpAdapter", role: "Radix router + /ready", hook: "onListen" },
]

const DOCS_TREE: readonly TreeNodeData[] = [
  {
    id: "getting-started",
    name: "getting-started/",
    note: "01",
    children: [
      { id: "quickstart.md", name: "quickstart.md", note: "Install + CLI" },
      { id: "why-latticejs.md", name: "why-latticejs.md", note: "Manifesto" },
      { id: "comparison.md", name: "comparison.md", note: "vs Nest/Fastify/Hono" },
      { id: "examples.md", name: "examples.md", note: "4 apps + ORMs" },
    ],
  },
  {
    id: "packages",
    name: "packages/",
    note: "02 · core",
    children: [
      { id: "core.md", name: "core.md", note: "DI + Graph IR" },
      { id: "http.md", name: "http.md", note: "Radix + WS" },
      { id: "data.md", name: "data.md", note: "dto + Tx" },
      { id: "events.md", name: "events.md", note: "Outbox + Saga" },
      { id: "cli.md", name: "cli.md", note: "15 commands" },
      { id: "devtools.md", name: "devtools.md", note: "Doctor + AST" },
    ],
  },
  {
    id: "adapters",
    name: "adapters/",
    note: "03 · 8 drivers",
    children: [
      { id: "adapters-readme.md", name: "README.md", note: "Matrix" },
      { id: "http-adapters.md", name: "http-adapters.md", note: "bun · express · fastify" },
      { id: "data-adapters.md", name: "data-adapters.md", note: "postgres · redis" },
      { id: "messaging-adapters.md", name: "messaging-adapters.md", note: "nats · kafka · sqs" },
    ],
  },
  {
    id: "concepts",
    name: "concepts/",
    note: "04 · deep dives",
    children: [
      { id: "modules-and-di.md", name: "modules-and-di.md", note: "5 scopes" },
      { id: "tenancy-isolation.md", name: "tenancy-and-isolation.md", note: "8 resolvers" },
      {
        id: "outbox-and-sagas.md",
        name: "transactional-outbox-and-sagas.md",
        note: "Compensations",
      },
      { id: "static-ast-and-aot.md", name: "static-ast-and-aot-boot.md", note: "Static AOT" },
    ],
  },
]

const SCENARIOS = [
  {
    id: "valid",
    title: "Tenant -> Transient Resolution",
    verdict: "VALID · Allowed",
    tone: "emerald" as const,
    detail:
      "Narrower tenant-scoped services may depend on singleton or transient helpers without leaking tenant state.",
  },
  {
    id: "widening",
    title: "Singleton -> Request Scope Dependency",
    verdict: "BLOCKED · Scope Widening",
    tone: "error" as const,
    detail:
      "LatticeJS rejects captive dependencies at bootstrap before a single request arrives and names the exact offending token pair.",
  },
  {
    id: "visibility",
    title: "Private Module Token Import",
    verdict: "BLOCKED · Unexported Provider",
    tone: "error" as const,
    detail:
      "Providers not listed in Module.exports stay private to their owning module and cannot be resolved externally.",
  },
]

/** Interactive Lifecycle & DI Simulator + Docs Hierarchy Explorer. */
export function InteractiveSimulators() {
  const [mode, setMode] = useState<"lifecycle" | "di">("lifecycle")
  const [appState, setAppState] = useState<"new" | "starting" | "running" | "rolled-back">("new")
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0]?.id ?? "valid")
  const [trace, setTrace] = useState<string[]>([
    "Application.create(AppModule) constructed validated graph (state=new).",
  ])

  const activeScenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0]

  const runBoot = () => {
    setAppState("running")
    setTrace([
      "1. Validate Application Graph: 0 cycles, 0 scope widening.",
      "2. Init singletons in topological order: EnvConfig -> Postgres -> Redis.",
      "3. Register onModuleReady & health probes (/health, /live, /ready).",
      "4. Start HttpAdapter listener -> state=running.",
    ])
  }

  const runRollback = () => {
    setAppState("rolled-back")
    setTrace([
      "1. PostgresDatabase.onModuleInit() initialized.",
      "2. ERR: RedisCacheAdapter health check timed out.",
      "3. Unwinding already-started hooks in strict reverse order (LIFO).",
      "4. Closed cleanly with zero leaked handles.",
    ])
  }

  return (
    <section className="dh-ruled-band">
      <div className="dh-ruled-inner flex flex-col gap-10 py-14 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <DhBadge tone="emerald">Runtime Safety</DhBadge>
            <h2 className="mt-3 text-3xl font-medium tracking-tight text-ink sm:text-4xl">
              Verify <span className="font-pixel text-signal-emerald">lifecycle</span> hooks, DI
              scopes, and docs structure.
            </h2>
          </div>
          <DhSegmentedControl
            value={mode}
            onChange={setMode}
            options={[
              { id: "lifecycle", label: "Lifecycle Simulator" },
              { id: "di", label: "DI Scope Checker" },
            ]}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-5 lg:col-span-7">
            {mode === "lifecycle" ? (
              <div className="rounded-2xl border border-line bg-well p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="text-ink-muted">State machine:</span>
                    <span className="rounded-full border border-signal-emerald/40 bg-signal-emerald/15 px-2.5 py-0.5 text-signal-emerald">
                      {appState}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={runBoot}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-signal-emerald px-3 py-1.5 font-mono text-xs font-medium text-dh-on-accent"
                    >
                      <Play className="size-3" />
                      <span>Simulate Boot</span>
                    </button>
                    <button
                      type="button"
                      onClick={runRollback}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 py-1.5 font-mono text-xs text-ink-subtle hover:text-ink"
                    >
                      <RotateCcw className="size-3" />
                      <span>Simulate Failure</span>
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {LIFECYCLE_RESOURCES.map((res) => (
                    <div
                      key={res.name}
                      className="rounded-xl border border-line bg-raised px-3.5 py-2.5"
                    >
                      <div className="flex items-center justify-between font-mono text-xs">
                        <span className="font-medium text-ink">{res.name}</span>
                        <span className="text-[10px] text-signal-emerald">{res.hook}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-muted">{res.role}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 space-y-1.5 rounded-xl border border-line bg-[#070d0a] p-3.5 font-code text-xs text-[#c6d6cd]">
                  {trace.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-line bg-well p-5">
                <div className="mb-4 flex flex-wrap gap-2">
                  {SCENARIOS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setScenarioId(s.id)}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors",
                        scenarioId === s.id
                          ? "border-signal-emerald bg-signal-emerald/15 text-ink"
                          : "border-line bg-raised text-ink-muted hover:text-ink",
                      )}
                    >
                      {s.title}
                    </button>
                  ))}
                </div>
                {activeScenario ? (
                  <div
                    className={cn(
                      "rounded-xl border p-4",
                      activeScenario.tone === "emerald"
                        ? "border-signal-emerald/45 bg-signal-emerald/10"
                        : "border-red-400/45 bg-red-500/10",
                    )}
                  >
                    <div className="flex items-center gap-2 font-mono text-xs font-semibold">
                      {activeScenario.tone === "emerald" ? (
                        <ShieldCheck className="size-4 text-signal-emerald" />
                      ) : (
                        <AlertTriangle className="size-4 text-red-400" />
                      )}
                      <span
                        className={
                          activeScenario.tone === "emerald" ? "text-signal-emerald" : "text-red-300"
                        }
                      >
                        {activeScenario.verdict}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink-subtle">
                      {activeScenario.detail}
                    </p>
                  </div>
                ) : null}
              </div>
            )}

            <DhCodeDiff />
          </div>

          <div className="flex flex-col gap-5 lg:col-span-5">
            <FileTreeExplorer nodes={DOCS_TREE} title="Organized docs/ Hierarchy (57+ pages)" />
          </div>
        </div>
      </div>
    </section>
  )
}
