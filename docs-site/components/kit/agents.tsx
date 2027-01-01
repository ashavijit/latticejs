"use client"

import {
  CheckCircle2,
  ChevronDown,
  FileText,
  Play,
  Send,
  ShieldAlert,
  Terminal,
} from "lucide-react"
import { motion } from "motion/react"
import { useState } from "react"
import { cn } from "@/lib/utils"

/** Streaming inspector / build activity timeline (starc007 AgentActivity). */
export function AgentActivity({
  steps = [
    { label: "analyzeProject() AST scan", detail: "Zero runtime imports · 14ms", done: true },
    {
      label: "validateGraph() topological sort",
      detail: "42 nodes · 0 cycles · 0 scope widening",
      done: true,
    },
    {
      label: "buildAsyncApiDocument() + openApiDocument()",
      detail: "OpenAPI 3.1 + AsyncAPI 3.0 emitted",
      done: true,
    },
    {
      label: "Write dist/aot.manifest.json",
      detail: "Ready for LATTICE_AOT_MANIFEST=dist/aot.manifest.json",
      done: true,
    },
  ],
}: {
  steps?: readonly { label: string; detail: string; done: boolean }[]
}) {
  return (
    <div className="rounded-2xl border border-line bg-well p-4">
      <div className="mb-3 flex items-center gap-2 font-mono text-xs font-semibold text-ink">
        <Terminal className="size-3.5 text-signal-emerald" />
        <span>lattice build --static activity</span>
      </div>
      <div className="flex flex-col gap-2.5 border-l border-line-strong pl-4">
        {steps.map((step) => (
          <div key={step.label} className="relative">
            <CheckCircle2 className="absolute top-0.5 -left-[22px] size-3.5 bg-well text-signal-emerald" />
            <p className="font-mono text-xs text-ink">{step.label}</p>
            <p className="text-[11px] text-ink-muted">{step.detail}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Capacity breakdown context meter (starc007 ContextMeter). */
export function ContextMeter({
  title = "Application Graph Node Budget",
  limit = 1000,
}: {
  title?: string
  limit?: number
}) {
  const segments = [
    { label: "Modules", count: 14, color: "#7c2d12" },
    { label: "Providers", count: 87, color: "#c2410c" },
    { label: "Routes + WS", count: 42, color: "#ea580c" },
    { label: "Events + Queues", count: 18, color: "#fdba74" },
  ]
  const used = segments.reduce((s, item) => s + item.count, 0)
  return (
    <div className="rounded-2xl border border-line bg-well p-4">
      <div className="flex items-center justify-between font-mono text-xs">
        <span className="font-medium text-ink">{title}</span>
        <span className="text-signal-emerald tabular-nums">
          {used} / {limit} nodes
        </span>
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-raised">
        {segments.map((seg) => (
          <div
            key={seg.label}
            title={`${seg.label}: ${seg.count}`}
            style={{ width: `${(seg.count / limit) * 100}%`, backgroundColor: seg.color }}
          />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3 font-mono text-[11px] text-ink-muted">
        {segments.map((seg) => (
          <span key={seg.label} className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs" style={{ backgroundColor: seg.color }} />
            {seg.label} ({seg.count})
          </span>
        ))}
      </div>
    </div>
  )
}

/** Interactive Tool / Saga Compensation Approval Card (starc007 ToolApproval / ApprovalCard). */
export function ToolApprovalCard() {
  const [status, setStatus] = useState<"pending" | "approved" | "rolled-back">("pending")
  return (
    <div className="rounded-2xl border border-line-strong bg-well p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 size-4 text-signal-emerald" />
          <div>
            <p className="font-mono text-xs font-semibold text-ink">
              Outbox Relay & Workflow Checkpoint
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              `OrderFulfillmentWorkflow` step `charge-payment` ready to execute or compensate.
            </p>
          </div>
        </div>
        <span className="rounded border border-signal-emerald/40 bg-signal-emerald/15 px-2 py-0.5 font-mono text-[10px] uppercase text-signal-emerald">
          {status}
        </span>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setStatus("approved")}
          className="rounded-lg bg-signal-emerald px-3 py-1.5 font-mono text-xs font-medium text-dh-on-accent"
        >
          Commit Step
        </button>
        <button
          type="button"
          onClick={() => setStatus("rolled-back")}
          className="rounded-lg border border-line-strong bg-raised px-3 py-1.5 font-mono text-xs text-ink-subtle hover:text-ink"
        >
          Run Compensations
        </button>
      </div>
    </div>
  )
}

/** Graph / Schema AST Diff card (starc007 FileDiff). */
export function AgentFileDiff() {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-well">
      <div className="flex items-center justify-between border-b border-line bg-raised px-4 py-2.5 font-mono text-xs">
        <span className="text-ink">lattice diff baseline.graph.json</span>
        <span className="text-signal-emerald">+2 added · 0 broken</span>
      </div>
      <div className="space-y-1 bg-code-well p-3 font-code text-xs">
        <p className="text-metric-green">
          + route:POST /orders (contract: CreateOrderDto -&gt; OrderDto)
        </p>
        <p className="text-metric-green">+ workflow:order-fulfillment (3 compensating steps)</p>
        <p className="text-ink-muted">~ module:orders exports [ORDERS_STORE, OrdersService]</p>
      </div>
    </div>
  )
}

/** Citations + AgentDisclosure + Streaming Prompt Inspector (starc007 PromptInput, VoiceOrb, Citations). */
export function DocsAssistantBox() {
  const [query, setQuery] = useState("How does transactional outbox guarantee atomicity?")
  const [reply, setReply] = useState(
    "Outbox writes persist records inside the active Database transaction (`tx`). `publishAfterCommit()` only dispatches after commit succeeds, eliminating dual-write races.",
  )
  const [openDisclosure, setOpenDisclosure] = useState(true)

  const handleRun = (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    setReply(
      `Inspecting query "${query.trim()}": LatticeJS resolves handlers deterministically via Application.inspect() and validates contracts with dto() before boot.`,
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-well p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <motion.span
            animate={{ scale: [1, 1.16, 1] }}
            transition={{ duration: 2.4, repeat: Infinity }}
            className="size-3 rounded-full bg-signal-emerald shadow-[0_0_12px_#ea580c]"
          />
          <span className="font-mono text-xs font-semibold text-ink">
            LatticeJS Graph Context Assistant
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpenDisclosure((o) => !o)}
          className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted hover:text-ink"
        >
          <span>Citations (2)</span>
          <ChevronDown
            className={cn("size-3.5 transition-transform", openDisclosure ? "rotate-180" : "")}
          />
        </button>
      </div>

      <p className="rounded-xl border border-line bg-raised p-3 text-xs leading-relaxed text-ink-subtle">
        {reply}
      </p>

      {openDisclosure ? (
        <div className="flex flex-wrap gap-2">
          {["docs/packages/events.md", "docs/getting-started/examples.md"].map((src) => (
            <span
              key={src}
              className="inline-flex items-center gap-1.5 rounded-full border border-signal-emerald/35 bg-signal-emerald/10 px-2.5 py-0.5 font-mono text-[10px] text-signal-emerald"
            >
              <FileText className="size-3" />
              {src}
            </span>
          ))}
        </div>
      ) : null}

      <form
        onSubmit={handleRun}
        className="flex items-center gap-2 rounded-xl border border-line bg-raised px-3 py-1.5"
      >
        <Play className="size-3.5 shrink-0 text-signal-emerald" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full bg-transparent font-mono text-xs text-ink outline-none"
        />
        <button
          type="submit"
          aria-label="Send query"
          className="rounded-lg bg-signal-emerald p-1.5 text-dh-on-accent"
        >
          <Send className="size-3.5" />
        </button>
      </form>
    </div>
  )
}
