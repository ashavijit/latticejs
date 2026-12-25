"use client"

import { ArrowRight, Check, Mail, Sparkles } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { cn } from "@/lib/utils"
import { DhSegmentedControl } from "./controls"
import { DhButton, DhDitherButton, DhRimButton, DhStatusDot } from "./primitives"

/** Central Core hub wired to 6 modules/adapters with animated signal pulse. */
export function DhAppHub() {
  const spokes = [
    { name: "latticejs-http", role: "Radix + OpenAPI" },
    { name: "latticejs-data", role: "DTO + Cache + Tx" },
    { name: "latticejs-events", role: "Outbox + Sagas" },
    { name: "adapter-postgres", role: "Savepoints" },
    { name: "adapter-redis", role: "RESP + Lua" },
    { name: "latticejs-devtools", role: "AST + Doctor" },
  ]

  return (
    <div className="dh-grid-beams relative rounded-2xl border border-line bg-well p-6">
      <div className="grid gap-4 md:grid-cols-3 md:items-center">
        <div className="flex flex-col gap-3">
          {spokes.slice(0, 3).map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between rounded-xl border border-line bg-raised px-3.5 py-2.5"
            >
              <div>
                <p className="font-mono text-xs font-medium text-ink">{item.name}</p>
                <p className="text-[11px] text-ink-muted">{item.role}</p>
              </div>
              <span className="h-0.5 w-6 bg-gradient-to-r from-signal-emerald/20 to-signal-emerald" />
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-signal-emerald/45 bg-raised p-6 text-center shadow-[0_0_50px_-16px_rgb(16_185_129_/_0.5)]">
          <div className="flex size-12 items-center justify-center rounded-xl border border-signal-emerald/50 bg-signal-emerald/15 font-mono text-sm font-bold text-signal-emerald">
            IR
          </div>
          <p className="mt-3 font-mono text-sm font-semibold text-ink">latticejs-core</p>
          <p className="mt-1 text-xs text-ink-muted">Zero runtime deps · Application Graph IR</p>
          <div className="mt-3">
            <DhStatusDot state="live" label="Deterministic DAG" />
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {spokes.slice(3, 6).map((item) => (
            <div
              key={item.name}
              className="flex items-center justify-between rounded-xl border border-line bg-raised px-3.5 py-2.5"
            >
              <span className="h-0.5 w-6 bg-gradient-to-r from-signal-emerald to-signal-emerald/20" />
              <div className="text-right">
                <p className="font-mono text-xs font-medium text-ink">{item.name}</p>
                <p className="text-[11px] text-ink-muted">{item.role}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Interactive Before / Diff / After animated code sheet (designs.here code-diff). */
export function DhCodeDiff() {
  const [mode, setMode] = useState<"before" | "diff" | "after">("diff")

  const lines = [
    { kind: "ctx", text: 'import { Application, Module } from "latticejs-core"' },
    { kind: "del", text: "// Before: ad-hoc decorator globals + express glue" },
    { kind: "del", text: "app.use(bodyParser()); app.get('/users', legacyHandler)" },
    { kind: "add", text: 'import { Contract, Controller, Get, HttpModule } from "latticejs-http"' },
    { kind: "add", text: 'import { dto, string, uuid } from "latticejs-data"' },
    { kind: "ctx", text: "@Controller('/users') export class UsersController {" },
    { kind: "add", text: "  @Get('/') @Contract({ response: UserList })" },
    { kind: "ctx", text: "  list() { return this.users.findAll() }" },
    { kind: "ctx", text: "}" },
  ] as const

  const filtered = lines.filter((line) =>
    mode === "before" ? line.kind !== "add" : mode === "after" ? line.kind !== "del" : true,
  )

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-raised">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-well px-4 py-3">
        <span className="font-mono text-xs text-ink-muted">src/users.controller.ts</span>
        <DhSegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { id: "before", label: "Before" },
            { id: "diff", label: "Diff" },
            { id: "after", label: "After" },
          ]}
        />
      </div>
      <div className="overflow-x-auto bg-[#070d0a] p-4 font-code text-xs leading-6">
        {filtered.map((line) => {
          if (line.kind === "ctx") {
            return (
              <div
                key={`${line.kind}-${line.text}`}
                className="flex gap-3 rounded px-2 text-[#cbd5e1]"
              >
                <span className="w-4 select-none text-[#4d6257]"> </span>
                <pre className="whitespace-pre text-[#cbd5e1]">{line.text}</pre>
              </div>
            )
          }
          return (
            <div
              key={`${line.kind}-${line.text}`}
              className={cn(
                "flex gap-3 rounded px-2",
                line.kind === "add"
                  ? "border-l-2 border-signal-emerald bg-signal-emerald/12 text-[#86efac]"
                  : "border-l-2 border-rose-400/70 bg-rose-500/12 text-rose-300 line-through decoration-rose-400/60",
              )}
            >
              <span className="w-4 select-none font-semibold">
                {line.kind === "add" ? "+" : "-"}
              </span>
              <pre className="whitespace-pre">{line.text}</pre>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Turning card deck selector (designs.here card-ring). */
export function DhCardRing() {
  const cards = [
    {
      title: "lattice doctor",
      tag: "Advisory",
      detail: "Checks 7 architecture rules across modules, orphan events, and tenant fallbacks.",
    },
    {
      title: "lattice openapi",
      tag: "Contracts",
      detail: "Generates OpenAPI 3.1 + JSON Schema 2020-12 straight from compiled DTOs.",
    },
    {
      title: "lattice asyncapi",
      tag: "Events",
      detail: "Emits AsyncAPI 3.0 from EventNodes, QueueNodes, and RFC 6455 sockets.",
    },
    {
      title: "lattice build --static",
      tag: "Zero side effects",
      detail:
        "Extracts AST graph & boots from dist/aot.manifest.json without running constructors.",
    },
  ]
  const [front, setFront] = useState(0)

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-well p-5">
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((card, index) => {
          const isFront = index === front
          return (
            <button
              key={card.title}
              type="button"
              onClick={() => setFront(index)}
              className={cn(
                "rounded-xl border p-4 text-left transition-all",
                isFront
                  ? "border-signal-emerald bg-raised shadow-[0_12px_32px_-12px_rgb(16_185_129_/_0.45)]"
                  : "border-line bg-canvas/60 opacity-75 hover:opacity-100",
              )}
            >
              <span className="font-mono text-[10px] uppercase tracking-wider text-signal-emerald">
                {card.tag}
              </span>
              <h4 className="mt-1 font-mono text-sm font-semibold text-ink">{card.title}</h4>
              <p className="mt-1.5 text-xs text-ink-muted">{card.detail}</p>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Dark blueprint sheet presenting the LatticeJS emblem (designs.here logo-sheet). */
export function DhLogoSheet() {
  return (
    <div
      className="relative flex min-h-44 flex-col items-center justify-center overflow-hidden rounded-2xl border border-signal-emerald/35 bg-[#040806] p-6"
      style={{
        backgroundImage: "radial-gradient(circle, rgb(16 185 129 / 0.25) 1px, transparent 1.2px)",
        backgroundSize: "14px 14px",
      }}
    >
      <div className="relative flex size-16 items-center justify-center rounded-2xl border border-signal-emerald/60 bg-gradient-to-br from-[#065f46] to-[#10b981] font-mono text-xl font-bold text-white shadow-[0_0_40px_rgb(16_185_129_/_0.5)]">
        L/JS
      </div>
      <span className="mt-3 font-mono text-xs uppercase tracking-widest text-[#a7f3d0]">
        latticejs · Application Graph IR
      </span>
    </div>
  )
}

/** Stepper and Timeline components in emerald green (designs.here stepper & timeline). */
export function DhStepperAndTimeline() {
  const steps = [
    { label: "Install & define AppModule", state: "done" as const, note: "Zero runtime deps" },
    { label: "Compile Application Graph", state: "done" as const, note: "Deterministic node IDs" },
    {
      label: "Run lattice doctor & asyncapi",
      state: "current" as const,
      note: "Static & runtime checks",
    },
    {
      label: "Publish dist/aot.manifest.json",
      state: "todo" as const,
      note: "Fast AOT production boot",
    },
  ]

  return (
    <div className="flex flex-col gap-5 rounded-2xl border border-line bg-well p-5">
      <div className="grid grid-cols-4 gap-2">
        {steps.map((step, i) => (
          <div key={step.label} className="flex items-center gap-2">
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px]",
                step.state === "done"
                  ? "bg-signal-emerald text-dh-on-accent"
                  : step.state === "current"
                    ? "border-2 border-signal-emerald text-signal-emerald"
                    : "border border-line-strong text-ink-faint",
              )}
            >
              {step.state === "done" ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="hidden truncate font-mono text-[11px] text-ink-subtle sm:inline">
              Phase {i + 1}
            </span>
          </div>
        ))}
      </div>

      <ol className="flex flex-col gap-3 border-l border-dashed border-line-strong pl-4">
        {steps.map((step) => (
          <li key={step.label} className="relative">
            <span
              className={cn(
                "absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-canvas",
                step.state === "done"
                  ? "bg-signal-emerald"
                  : step.state === "current"
                    ? "bg-[#6ee7b7]"
                    : "bg-ink-faint",
              )}
            />
            <p className="font-mono text-xs font-medium text-ink">{step.label}</p>
            <p className="text-[11px] text-ink-muted">{step.note}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Dithered emerald closing call to action (designs.here cta-banner). */
export function DhCtaBanner({
  title = "Start with one graph. Scale across adapters.",
  text = "Install latticejs, inspect every module without side effects, and ship dual ESM/CJS builds with CI benchmarks.",
  primaryHref = "/docs/getting-started/quickstart",
  primaryLabel = "Read Quickstart",
  secondaryHref = "/examples",
  secondaryLabel = "Explore Examples",
}: {
  title?: string
  text?: string
  primaryHref?: string
  primaryLabel?: string
  secondaryHref?: string
  secondaryLabel?: string
}) {
  return (
    <section className="dh-ruled-band">
      <div className="dh-ruled-inner py-14 sm:py-16">
        <div className="dh-cta-panel flex flex-col items-start justify-between gap-8 p-8 sm:p-12 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <span className="font-mono text-xs uppercase tracking-widest text-[#d1fae5]">
              latticejs v0.1.0 · MIT
            </span>
            <h2 className="mt-3 text-3xl font-medium tracking-tight text-white sm:text-4xl">
              {title}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#ecfdf5]/90 sm:text-base">{text}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link href={primaryHref}>
              <DhRimButton className="border-white/30 bg-white text-[#022c22]">
                {primaryLabel}
              </DhRimButton>
            </Link>
            <Link
              href={secondaryHref}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/35 bg-black/25 px-4 font-mono text-xs text-white transition-colors hover:bg-black/40"
            >
              <span>{secondaryLabel}</span>
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}

/** 404 / 500 dithered error view switcher (designs.here error-pages). */
export function DhErrorPages({ initialCode = "404" }: { initialCode?: "404" | "500" }) {
  const [mode, setMode] = useState<"404" | "500" | "maintenance">(initialCode)
  const copy = {
    "404": {
      code: "404",
      title: "This route is not in the graph",
      text: "The documentation path may have moved during the folder reorganization.",
    },
    "500": {
      code: "500",
      title: "Runtime handshake interrupted",
      text: "Check application health probes at /health and inspect recent graph diffs.",
    },
    maintenance: {
      code: "503",
      title: "Static docs deploy in progress",
      text: "Cloudflare Workers static asset rollout completes in under two minutes.",
    },
  }[mode]

  return (
    <div className="rounded-2xl border border-line bg-well p-8 text-center">
      <div className="mb-6 flex justify-center">
        <DhSegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { id: "404", label: "404" },
            { id: "500", label: "500" },
            { id: "maintenance", label: "503" },
          ]}
        />
      </div>
      <p className="dh-oops-code">{copy.code}</p>
      <h2 className="mt-2 text-2xl font-medium text-ink">{copy.title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">{copy.text}</p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href="/">
          <DhDitherButton>Back to home</DhDitherButton>
        </Link>
        <Link href="/docs">
          <DhRimButton>Browse Docs</DhRimButton>
        </Link>
      </div>
    </div>
  )
}

/** Open-source edition comparison + email preview + sign-in/contact showcase cards (designs.here pricing, contact-form, sign-in-card, emails, review-wall). */
export function DhEcosystemInteractiveCards() {
  const [submitted, setSubmitted] = useState(false)
  const [email, setEmail] = useState("dev@latticejs.avijits.in")
  const [edition, setEdition] = useState<"core" | "full">("core")

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {/* Edition Card */}
      <div className="flex flex-col justify-between rounded-2xl border border-line bg-well p-5">
        <div>
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase text-signal-emerald">Bundle Profiles</span>
            <DhSegmentedControl
              value={edition}
              onChange={setEdition}
              options={[
                { id: "core", label: "Core" },
                { id: "full", label: "Full Stack" },
              ]}
            />
          </div>
          <h4 className="mt-4 font-mono text-lg font-semibold text-ink">
            {edition === "core" ? "latticejs (Umbrella)" : "Event-Driven + Adapters"}
          </h4>
          <p className="mt-1 text-xs text-ink-muted">
            {edition === "core"
              ? "Re-exports core, http, and data with 0 third-party core deps."
              : "Adds events, outbox, sagas, queues, postgres, redis, and NATS/Kafka/SQS."}
          </p>
          <pre className="mt-4 rounded-lg border border-line bg-code-well p-3 font-code text-[11px] text-metric-green">
            {edition === "core"
              ? "pnpm add latticejs"
              : "pnpm add latticejs latticejs-events latticejs-adapter-postgres latticejs-adapter-redis"}
          </pre>
        </div>
        <Link href="/docs/getting-started/quickstart" className="mt-4 inline-block">
          <DhDitherButton className="w-full">Install Guide</DhDitherButton>
        </Link>
      </div>

      {/* Contact / Token Preview Card (sign-in-card & contact-form) */}
      <div className="overflow-hidden rounded-2xl border border-line bg-well">
        <div
          className="h-14 border-b border-line"
          style={{
            background:
              "radial-gradient(circle, rgb(16 185 129 / 0.45) 1px, transparent 1.2px) 0 0 / 6px 6px, linear-gradient(90deg, #065f46, #10b981)",
          }}
        />
        <div className="p-5">
          <h4 className="font-mono text-sm font-semibold text-ink">Release Notification Card</h4>
          <p className="mt-1 text-xs text-ink-muted">
            Receive release checksums & changelog digests when tags cut.
          </p>
          {submitted ? (
            <div className="mt-4 rounded-lg border border-signal-emerald/40 bg-signal-emerald/10 p-3 font-mono text-xs text-signal-emerald">
              Subscribed preview for {email}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                setSubmitted(true)
              }}
              className="mt-4 flex flex-col gap-2.5"
            >
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="rounded-lg border border-line bg-raised px-3 py-2 font-mono text-xs text-ink outline-none focus:border-signal-emerald"
              />
              <DhButton type="submit" className="w-full">
                Preview Release Alert
              </DhButton>
            </form>
          )}
        </div>
      </div>

      {/* Email Dither Template Preview (recoloured emerald instead of blue) */}
      <div className="overflow-hidden rounded-2xl border border-line bg-well">
        <div className="flex items-center justify-between border-b border-line bg-[#065f46] px-4 py-3 text-white">
          <span className="flex items-center gap-2 font-mono text-xs font-medium">
            <Mail className="size-3.5" />
            Release Dispatch Email (Emerald)
          </span>
          <Sparkles className="size-3.5 text-[#a7f3d0]" />
        </div>
        <div className="space-y-3 p-5 text-xs">
          <p className="font-mono font-semibold text-ink">latticejs@0.1.0 is ready</p>
          <p className="leading-relaxed text-ink-muted">
            All 7 canonical packages and 8 official adapters verified green across 40 suites and
            deployed with provenance attestation.
          </p>
          <div className="rounded-lg border border-line bg-raised p-3 font-mono text-[11px] text-signal-emerald">
            npx latticejs-cli doctor --strict
          </div>
        </div>
      </div>
    </div>
  )
}
