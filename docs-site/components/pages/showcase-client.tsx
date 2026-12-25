"use client"

import { Boxes, Cpu, Database, LayoutGrid, Plug, Terminal } from "lucide-react"
import { useState } from "react"
import { ALL_BACKGROUND_VARIANTS, DhBackgroundSurface } from "@/components/dh/backgrounds"
import {
  DhAppHub,
  DhCardRing,
  DhCodeDiff,
  DhEcosystemInteractiveCards,
  DhErrorPages,
  DhLogoSheet,
  DhStepperAndTimeline,
} from "@/components/dh/blocks"
import {
  DhAccordion,
  DhBreadcrumbs,
  DhDropdownMenu,
  DhFormSuite,
  DhNotchToolbar,
  DhOverlayPair,
  DhPagination,
  DhSegmentedControl,
  DhSideNav,
  DhStatusIsland,
  DhTabs,
  DhTooltip,
} from "@/components/dh/controls"
import {
  DhAiOrb,
  DhAlert,
  DhAvatarGroup,
  DhBadge,
  DhBoatLoader,
  DhButton,
  DhDitherButton,
  DhDotMatrix,
  DhEmptyState,
  DhKeyChip,
  DhNotice,
  DhRimButton,
  DhSkeleton,
  DhSpinner,
  DhStatusDot,
  DhToastDemo,
} from "@/components/dh/primitives"
import {
  AgentActivity,
  AgentFileDiff,
  ContextMeter,
  DocsAssistantBox,
  ToolApprovalCard,
} from "@/components/kit/agents"
import {
  LatticeBarChart,
  LatticeBumpChart,
  LatticeDonutChart,
  LatticeDotHistogram,
  LatticeFunnelChart,
  LatticeHeatCalendar,
  LatticeLineChart,
  LatticeSankeyChart,
  LatticeStatusBar,
  LatticeTreemap,
} from "@/components/kit/charts"
import {
  BouncyAccordion,
  DockBar,
  DynamicIslandWidget,
  FileTreeExplorer,
  KitCopyButton,
  KitFeedbackWidget,
  KitNotificationBell,
  KitShareButton,
  KitTaskCheck,
  KitUpvoteButton,
  Magnetic,
  MorphingSearchChips,
  MorphingTabs,
  NumberTicker,
  ProjectFolderCard,
  SplitFlap,
  SwipeDeck,
  TextScramble,
  TextShimmer,
  TiltCard,
  WaveReveal,
} from "@/components/kit/motion-primitives"

const DOCK_ITEMS = [
  { id: "core", label: "Core", icon: <Boxes className="size-4" /> },
  { id: "http", label: "HTTP", icon: <LayoutGrid className="size-4" /> },
  { id: "data", label: "Data", icon: <Database className="size-4" /> },
  { id: "cli", label: "CLI", icon: <Terminal className="size-4" /> },
  { id: "adapters", label: "Adapters", icon: <Plug className="size-4" /> },
  { id: "ast", label: "AST", icon: <Cpu className="size-4" /> },
]

export function ComponentsShowcaseClient() {
  const [group, setGroup] = useState<string>("All")
  const [seg, setSeg] = useState("graph")
  const [tab, setTab] = useState("metrics")
  const [sideActive, setSideActive] = useState("core")
  const [dockActive, setDockActive] = useState("core")
  const [morphTab, setMorphTab] = useState("Charts")
  const [chip, setChip] = useState("Emerald")

  const show = (section: string) => group === "All" || group === section

  return (
    <section className="dh-ruled-band py-14 sm:py-20">
      <div className="dh-ruled-inner flex flex-col gap-12">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <DhBadge tone="emerald">
              designs.here (82 Free Designs) × starc007/ui-components
            </DhBadge>
            <DhStatusDot state="live" label="Emerald Green Palette (--dh-accent)" />
          </div>
          <h1 className="text-4xl font-medium tracking-tight text-ink sm:text-5xl">
            Emerald UI &amp; Devtools Component System
          </h1>
          <p className="max-w-3xl text-base leading-relaxed text-ink-muted">
            Every primitive, block, form control, AI/agent trace card, interactive chart, motion
            component, and green shader background from{" "}
            <code className="text-ink">api.designs.here/mcp</code> and{" "}
            <code className="text-ink">starc007/ui-components</code> unified under LatticeJS.
          </p>
          <MorphingSearchChips
            chips={[
              "All",
              "Actions & Status",
              "Controls & Forms",
              "Blocks",
              "Charts",
              "Motion & Agents",
              "Backgrounds",
            ]}
            selected={group}
            onToggle={setGroup}
          />
        </div>

        {/* 1. Actions & Status */}
        {show("Actions & Status") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              01 · Actions, Loaders, Badges &amp; Status (designs.here)
            </h2>
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-well p-6">
              <Magnetic>
                <DhDitherButton>Dither Action</DhDitherButton>
              </Magnetic>
              <DhRimButton>Rim Button</DhRimButton>
              <DhButton>Solid Emerald</DhButton>
              <DhDitherButton quiet>Quiet Dither</DhDitherButton>
              <DhStatusIsland />
              <DynamicIslandWidget />
              <DhAiOrb />
              <DhKeyChip keys={["⌘", "K"]} />
              <DhStatusDot state="live" label="live" />
              <DhStatusDot state="waiting" label="waiting" />
              <DhStatusDot state="down" label="down" />
              <DhBadge tone="emerald">v0.1.0</DhBadge>
              <DhBadge tone="pine">0 deps</DhBadge>
              <DhNotice tone="done">build verified</DhNotice>
              <DhNotice tone="warn">strict check</DhNotice>
              <DhSpinner label="Inspecting..." />
              <DhDotMatrix />
              <DhBoatLoader />
              <DhAvatarGroup
                members={[
                  { initials: "AS", name: "Avijit", live: true },
                  { initials: "LC", name: "Core" },
                  { initials: "HT", name: "HTTP" },
                  { initials: "+5", name: "Adapters" },
                ]}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <DhAlert
                title="Preflight Clean"
                body="All module imports & scope lifetimes validated."
              />
              <DhToastDemo />
              <DhEmptyState
                title="No baseline snapshots yet"
                description="Capture a graph baseline with lattice graph --format=json."
                actionLabel="Emit Baseline"
              />
            </div>
            <DhSkeleton lines={2} />
          </div>
        ) : null}

        {/* 2. Controls & Forms */}
        {show("Controls & Forms") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              02 · Navigation, Overlays &amp; Forms
            </h2>
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-well p-6">
              <DhSegmentedControl
                value={seg}
                onChange={setSeg}
                options={[
                  { id: "graph", label: "Graph" },
                  { id: "routes", label: "Routes" },
                  { id: "doctor", label: "Doctor" },
                ]}
              />
              <DhTabs
                active={tab}
                onSelect={setTab}
                items={[
                  { id: "metrics", label: "Metrics" },
                  { id: "events", label: "Outbox" },
                  { id: "sagas", label: "Sagas" },
                ]}
              />
              <DhBreadcrumbs items={[{ label: "docs", href: "/docs" }, { label: "components" }]} />
              <DhPagination />
              <DhDropdownMenu />
              <DhOverlayPair />
              <DhNotchToolbar />
              <DhTooltip tip="Emerald hover tooltip">
                <DhRimButton arrow={false}>Hover Tooltip</DhRimButton>
              </DhTooltip>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <DhSideNav
                activeId={sideActive}
                onSelect={setSideActive}
                items={[
                  { id: "core", label: "latticejs-core", group: "Packages" },
                  { id: "http", label: "latticejs-http", group: "Packages" },
                  { id: "pg", label: "adapter-postgres", group: "Adapters" },
                  { id: "redis", label: "adapter-redis", group: "Adapters" },
                ]}
              />
              <div className="lg:col-span-2">
                <DhFormSuite />
              </div>
            </div>

            <DhAccordion
              items={[
                {
                  id: "a1",
                  title: "How are --dh-* CSS tokens scoped?",
                  body: "Mapped globally in globals.css to emerald green (#10b981 dark / #059669 light) without touching base geometry.",
                },
                {
                  id: "a2",
                  title: "Do overlays support keyboard navigation?",
                  body: "Buttons, accordions, segmented controls, and search inputs expose full ARIA labels and focus outlines.",
                },
              ]}
            />
          </div>
        ) : null}

        {/* 3. Blocks */}
        {show("Blocks") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              03 · Rich Blocks, Timeline, Logo Sheet &amp; Cards
            </h2>
            <DhAppHub />
            <div className="grid gap-6 lg:grid-cols-2">
              <DhCodeDiff />
              <DhCardRing />
              <DhLogoSheet />
              <DhStepperAndTimeline />
            </div>
            <DhEcosystemInteractiveCards />
            <DhErrorPages />
          </div>
        ) : null}

        {/* 4. Charts */}
        {show("Charts") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              04 · Data Visualization Suite (starc007/ui-components Charts)
            </h2>
            <div className="grid gap-6 lg:grid-cols-2">
              <LatticeBarChart
                title="Throughput (req/s)"
                unit="req/s"
                data={[
                  { label: "LatticeJS R2", value: 41200, highlight: true },
                  { label: "LatticeJS R1", value: 34800 },
                ]}
              />
              <LatticeLineChart
                title="Overhead Trajectory"
                unit="%"
                series={[
                  { x: "R1", y: 61.6 },
                  { x: "R2", y: 48 },
                  { x: "R3", y: 33 },
                  { x: "R4", y: 26.5 },
                  { x: "R7", y: 14 },
                ]}
              />
              <LatticeSankeyChart />
              <LatticeTreemap />
              <LatticeDonutChart
                title="Boot Phase Allocation"
                segments={[
                  { label: "Load", value: 22, color: "#065f46" },
                  { label: "Graph", value: 13, color: "#059669" },
                  { label: "DI", value: 17, color: "#10b981" },
                  { label: "HTTP", value: 19, color: "#34d399" },
                ]}
              />
              <LatticeFunnelChart />
              <LatticeDotHistogram />
              <LatticeBumpChart />
              <LatticeStatusBar />
              <LatticeHeatCalendar />
            </div>
          </div>
        ) : null}

        {/* 5. Motion & Agent UI */}
        {show("Motion & Agents") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              05 · Motion Primitives &amp; Agent / Devtools Components
            </h2>
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-well p-6">
              <SplitFlap value="LATTICE 0.1.0" length={13} />
              <DockBar items={DOCK_ITEMS} activeId={dockActive} onSelect={setDockActive} />
              <MorphingTabs
                tabs={["Charts", "Motion", "Agents"]}
                active={morphTab}
                onChange={setMorphTab}
              />
              <MorphingSearchChips
                chips={["Emerald", "Graph IR", "Static AST"]}
                selected={chip}
                onToggle={setChip}
              />
              <KitCopyButton text="pnpm add latticejs" />
              <KitTaskCheck label="Verified 40 Vitest suites" />
              <KitUpvoteButton />
              <KitShareButton url="https://latticejs.avijits.in/components" />
              <KitNotificationBell />
              <KitFeedbackWidget />
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <TiltCard className="p-5">
                <TextScramble
                  text="0 RUNTIME DEPENDENCIES"
                  className="text-sm font-semibold text-signal-emerald"
                />
                <p className="mt-2 text-xs text-ink-muted">
                  <WaveReveal text="Move cursor across TiltCard for emerald specular lighting." />
                </p>
                <p className="mt-3 font-mono text-lg font-bold text-ink">
                  <TextShimmer>
                    <NumberTicker value={427} suffix=" green tests" />
                  </TextShimmer>
                </p>
              </TiltCard>
              <ProjectFolderCard
                name="docs/adapters"
                count="8 official adapters"
                tags={["bun", "express", "fastify", "postgres", "redis", "nats", "kafka", "sqs"]}
              />
              <SwipeDeck
                cards={[
                  {
                    id: "c1",
                    title: "Step 1: Inspect",
                    subtitle: "AST",
                    body: "analyzeProject() builds a graph with zero side effects.",
                  },
                  {
                    id: "c2",
                    title: "Step 2: Validate",
                    subtitle: "Doctor",
                    body: "runDoctor() verifies exports, scopes, and event consumers.",
                  },
                  {
                    id: "c3",
                    title: "Step 3: Boot AOT",
                    subtitle: "Runtime",
                    body: "bootAot() starts directly from dist/aot.manifest.json.",
                  },
                ]}
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <AgentActivity />
              <ToolApprovalCard />
              <ContextMeter />
              <AgentFileDiff />
              <DocsAssistantBox />
              <BouncyAccordion
                items={[
                  {
                    id: "m1",
                    q: "Physics-backed springs",
                    a: "Every motion primitive shares SPRING_PRESS and SPRING_LAYOUT from lib/ease.ts.",
                  },
                  {
                    id: "m2",
                    q: "Accessible Data Tables",
                    a: "Every SVG chart preserves tabular values cleanly in the DOM.",
                  },
                ]}
              />
            </div>

            <FileTreeExplorer
              nodes={[
                {
                  id: "docs-root",
                  name: "docs/",
                  note: "Organized tree",
                  children: [
                    { id: "gs", name: "getting-started/", note: "3 guides" },
                    { id: "pkgs", name: "packages/", note: "6 specs" },
                    { id: "adp", name: "adapters/", note: "8 drivers" },
                    { id: "con", name: "concepts/", note: "12 deep dives" },
                  ],
                },
              ]}
            />
          </div>
        ) : null}

        {/* 6. All 17 Procedural Green Backgrounds */}
        {show("Backgrounds") ? (
          <div className="flex flex-col gap-6 border-t border-line pt-8">
            <h2 className="font-mono text-sm font-semibold uppercase tracking-wider text-signal-emerald">
              06 · 17 Procedural Emerald Surfaces (designs.here Backgrounds)
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {ALL_BACKGROUND_VARIANTS.map((variant) => (
                <DhBackgroundSurface key={variant} variant={variant} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  )
}
