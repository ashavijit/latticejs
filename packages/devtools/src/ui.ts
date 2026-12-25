import type { IncomingMessage, ServerResponse } from "node:http"
import { type ApplicationGraph, normalizeGraph } from "latticejs-core"
import { type DoctorFinding, runDoctor } from "./doctor.js"
import { renderGraphDot, renderGraphMermaid } from "./render.js"

export interface DevtoolsUiOptions {
  /** Title displayed in the header and browser tab. */
  title?: string
  /** Optional pre-computed doctor findings (defaults to running `runDoctor(graph)`). */
  findings?: readonly DoctorFinding[]
  /** Optional live API base (e.g. `/__lattice/api`) enabling live state polling in the SPA. */
  liveApiBase?: string
}

export interface DevtoolsServerOptions {
  /** Returns the current Application Graph (called per request or once). */
  getGraph: () => ApplicationGraph | Promise<ApplicationGraph>
  /** Optional live runtime state (health, outbox, DLQ, workflow runs) exposed at `/__lattice/api/state`. */
  getState?: () => unknown | Promise<unknown>
  /** Title shown in the UI. */
  title?: string
  /** Mount prefix. Defaults to `/__lattice`. */
  basePath?: string
}

/**
 * Generates a self-contained single-file HTML explorer for an Application Graph.
 *
 * Works offline straight from `file://` (`lattice graph --format=html`) and also powers the
 * live server (`lattice ui` / `lattice dev --ui`) when `liveApiBase` is provided.
 */
export function renderDevtoolsHtml(
  graph: ApplicationGraph,
  options: DevtoolsUiOptions = {},
): string {
  const normalized = normalizeGraph(graph)
  const findings = options.findings ?? runDoctor(normalized)
  const mermaid = renderGraphMermaid(normalized)
  const dot = renderGraphDot(normalized)
  const title = options.title ?? `LatticeJS Devtools — ${normalized.root}`
  const payload = safeJsonForScript({
    graph: normalized,
    findings,
    mermaid,
    dot,
    liveApiBase: options.liveApiBase ?? null,
    generatedAt: new Date().toISOString(),
  })

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  @property --sb-thumb {
    syntax: "<color>";
    inherits: true;
    initial-value: transparent;
  }

  :root {
    color-scheme: dark;
    --bg: #050706;
    --panel: #090e0b;
    --panel-2: #0f1813;
    --panel-3: #15221b;
    --line: rgba(255, 255, 255, 0.1);
    --line-strong: rgba(52, 211, 153, 0.32);
    --ink: #ecfdf5;
    --ink-soft: #c6d6cd;
    --muted: #84968c;
    --faint: #4d6257;
    --accent: #10b981;
    --accent-bright: #34d399;
    --on-accent: #022c22;
    --warn: #fbbf24;
    --info: #38bdf8;
    --err: #fb7185;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }

  [data-theme="light"] {
    color-scheme: light;
    --bg: #f6faf7;
    --panel: #ffffff;
    --panel-2: #ebf3ee;
    --panel-3: #e0ede5;
    --line: rgba(6, 78, 59, 0.13);
    --line-strong: rgba(5, 150, 105, 0.35);
    --ink: #07130d;
    --ink-soft: #1f3329;
    --muted: #4b6156;
    --faint: #7d9388;
    --accent: #059669;
    --accent-bright: #047857;
    --on-accent: #ffffff;
    --warn: #d97706;
    --info: #0284c7;
    --err: #dc2626;
  }

  * { box-sizing: border-box; }
  html {
    scrollbar-width: thin;
    scrollbar-color: rgba(16, 185, 129, 0.28) transparent;
  }
  body {
    margin: 0;
    font-family: var(--sans);
    background: var(--bg);
    color: var(--ink);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }

  /* Minimal reveal-on-hover inner scrollbars */
  .scroll-min {
    --sb-thumb: transparent;
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;
    transition: --sb-thumb 180ms ease, scrollbar-color 180ms ease;
  }
  .scroll-min::-webkit-scrollbar { width: 5px; height: 5px; }
  .scroll-min::-webkit-scrollbar-track { background: transparent; }
  .scroll-min::-webkit-scrollbar-thumb { background: var(--sb-thumb); border-radius: 9999px; }
  .scroll-min:hover,
  .scroll-min:focus-within {
    --sb-thumb: rgba(16, 185, 129, 0.36);
    scrollbar-color: rgba(16, 185, 129, 0.36) transparent;
  }

  header {
    display: flex; align-items: center; justify-content: space-between; gap: 14px;
    padding: 12px 24px; border-bottom: 1px solid var(--line);
    background: color-mix(in srgb, var(--panel) 88%, transparent);
    backdrop-filter: blur(10px);
    position: sticky; top: 0; z-index: 20; flex-wrap: wrap;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 14px; letter-spacing: -0.01em; }
  .brand svg { width: 24px; height: 24px; flex: none; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    font-family: var(--mono); font-size: 11px; padding: 3px 9px;
    border-radius: 999px; border: 1px solid var(--line); color: var(--muted);
    background: var(--panel-2);
  }
  .pill.live { color: var(--accent-bright); border-color: var(--line-strong); background: rgba(16, 185, 129, 0.12); }
  .dot-live {
    width: 6px; height: 6px; border-radius: 999px; background: var(--accent-bright);
    box-shadow: 0 0 8px var(--accent); animation: pulse-live 1.8s ease-in-out infinite;
  }
  @keyframes pulse-live {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.8); }
  }

  .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  button, input {
    font-family: inherit; font-size: 12px; border-radius: 8px; border: 1px solid var(--line);
    background: var(--panel-2); color: var(--ink); padding: 6px 11px;
    transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
  }
  input[type="search"] { width: 240px; font-family: var(--mono); }
  input[type="search"]:focus { outline: none; border-color: var(--accent); }
  button { cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  button:hover { border-color: var(--line-strong); }
  button.active {
    background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 600;
  }
  label.toggle-check {
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
    font-family: var(--mono); font-size: 11px; color: var(--muted);
    padding: 5px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel-2);
  }
  label.toggle-check input { width: auto; padding: 0; accent-color: var(--accent); }

  .metrics {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
    gap: 10px; padding: 14px 24px; border-bottom: 1px solid var(--line);
    background: radial-gradient(ellipse 60% 100% at 10% 0%, rgba(16, 185, 129, 0.06), transparent);
  }
  .metric {
    background: var(--panel); border: 1px solid var(--line); border-radius: 10px;
    padding: 10px 13px; display: flex; flex-direction: column; gap: 2px;
  }
  .metric:hover { border-color: var(--line-strong); }
  .metric .label { font-family: var(--mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
  .metric .row { display: flex; align-items: baseline; justify-content: space-between; margin-top: 3px; }
  .metric .value { font-size: 22px; font-weight: 700; font-family: var(--mono); letter-spacing: -0.02em; color: var(--ink); }
  .metric .sub { font-family: var(--mono); font-size: 10px; color: var(--accent-bright); }

  nav.tabs {
    display: flex; gap: 6px; padding: 10px 24px; border-bottom: 1px solid var(--line);
    background: var(--panel); flex-wrap: wrap;
  }
  nav.tabs button { font-family: var(--mono); font-size: 12px; padding: 7px 12px; }
  .tab-count {
    font-size: 10px; padding: 1px 6px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.09); color: inherit;
  }
  button.active .tab-count { background: rgba(0, 0, 0, 0.16); }

  main { padding: 20px 24px 40px; max-width: 1480px; margin: 0 auto; }
  .split { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
  @media (max-width: 1020px) { .split { grid-template-columns: 1fr; } }

  .card {
    background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
    padding: 16px; overflow: auto;
  }
  .stack { display: flex; flex-direction: column; gap: 16px; }
  .toolbar-row {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    margin-bottom: 12px; flex-wrap: wrap;
  }
  .chip-group { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip {
    font-family: var(--mono); font-size: 11px; padding: 4px 9px; border-radius: 999px;
    border: 1px solid var(--line); background: var(--panel-2); color: var(--muted); cursor: pointer;
  }
  .chip.active { border-color: var(--accent); color: var(--accent-bright); background: rgba(16, 185, 129, 0.12); }

  .canvas-wrap {
    position: relative; border: 1px solid var(--line); border-radius: 10px;
    background: var(--bg);
    background-image: radial-gradient(rgba(16, 185, 129, 0.16) 1px, transparent 1px);
    background-size: 18px 18px;
    overflow: auto; max-height: 440px;
  }
  .canvas-wrap svg { display: block; min-width: 780px; height: auto; }
  .svg-node { cursor: pointer; transition: opacity 140ms ease; }
  .svg-node:hover rect { stroke: var(--accent-bright); }

  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 9px 11px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-family: var(--mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: rgba(16, 185, 129, 0.03); }

  code, pre { font-family: var(--mono); font-size: 12px; }
  pre {
    background: var(--panel-2); border: 1px solid var(--line);
    padding: 14px; border-radius: 10px; overflow: auto; margin: 0; line-height: 1.55;
  }

  .badge {
    display: inline-flex; align-items: center; gap: 4px;
    font-family: var(--mono); font-size: 10.5px; padding: 2px 7px; border-radius: 5px;
    border: 1px solid var(--line); background: var(--panel-2); color: var(--ink-soft);
  }
  .badge.warning { color: var(--warn); border-color: rgba(251, 191, 36, 0.45); background: rgba(251, 191, 36, 0.08); }
  .badge.info { color: var(--info); border-color: rgba(56, 189, 248, 0.45); background: rgba(56, 189, 248, 0.08); }
  .badge.error { color: var(--err); border-color: rgba(251, 113, 133, 0.45); background: rgba(251, 113, 133, 0.08); }
  .badge.ok, .badge.emerald { color: var(--accent-bright); border-color: var(--line-strong); background: rgba(16, 185, 129, 0.12); }

  .method-get { color: #34d399; border-color: rgba(52, 211, 153, 0.4); background: rgba(16, 185, 129, 0.12); }
  .method-post { color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); background: rgba(56, 189, 248, 0.12); }
  .method-put, .method-patch { color: #fbbf24; border-color: rgba(251, 191, 36, 0.4); background: rgba(251, 191, 36, 0.12); }
  .method-delete { color: #fb7185; border-color: rgba(251, 113, 133, 0.4); background: rgba(251, 113, 133, 0.12); }
  .method-ws { color: #a7f3d0; border-color: rgba(167, 243, 208, 0.45); background: rgba(16, 185, 129, 0.18); }

  .node-row {
    padding: 9px 11px; border: 1px solid var(--line); border-radius: 8px;
    margin-bottom: 8px; cursor: pointer; background: var(--panel-2);
    transition: border-color 140ms ease, transform 140ms ease;
  }
  .node-row:last-child { margin-bottom: 0; }
  .node-row:hover { border-color: var(--line-strong); transform: translateY(-1px); }
  .node-row.selected { border-color: var(--accent); background: rgba(16, 185, 129, 0.1); }
  .graph-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(265px, 1fr)); gap: 12px; }
  .module-box { border: 1px solid var(--line); border-radius: 10px; padding: 12px; background: var(--panel); }
  .module-title {
    font-family: var(--mono); font-weight: 700; font-size: 13px; margin-bottom: 10px;
    display: flex; justify-content: space-between; align-items: center; color: var(--ink);
  }
  .saga-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 12px; }
  .saga-card { border: 1px solid var(--line); border-radius: 10px; padding: 14px; background: var(--panel-2); }
  .saga-steps { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
  .saga-arrow { color: var(--accent); font-family: var(--mono); font-size: 12px; }
  .live-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .kv-row { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--line); font-family: var(--mono); font-size: 12px; }
  .kv-row:last-child { border-bottom: none; }
  .jump-link {
    background: none; border: none; padding: 0; color: var(--accent-bright); font-family: var(--mono);
    font-size: 12px; text-align: left; cursor: pointer;
  }
  .jump-link:hover { text-decoration: underline; }
  h3 { margin: 0 0 8px; font-size: 15px; font-weight: 600; color: var(--ink); }
  h4 { margin: 14px 0 6px; font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  ul.clean { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .muted { color: var(--muted); font-size: 12px; }
  .sticky-aside { position: sticky; top: 76px; max-height: calc(100vh - 96px); }
  .hidden { display: none !important; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#090e0b" stroke="#10b981" stroke-opacity="0.45"/>
      <path d="M8 10L16 6L24 10V22L16 26L8 22V10Z" stroke="#10b981" stroke-width="1.6"/>
      <path d="M8 10L16 15L24 10M16 15V26" stroke="#34d399" stroke-width="1.4"/>
      <circle cx="16" cy="15" r="2.2" fill="#6ee7b7"/>
    </svg>
    <span>LatticeJS Devtools</span>
    <span class="pill" id="root-pill"></span>
    <span class="pill live hidden" id="live-pill"><span class="dot-live"></span>LIVE · 3s</span>
  </div>
  <div class="controls">
    <input id="search" type="search" placeholder="Filter modules, routes, events..." />
    <label class="toggle-check"><input id="toggle-internal" type="checkbox" /> internal nodes</label>
    <button id="refresh-btn" class="hidden" type="button">Refresh</button>
    <button id="theme-btn" type="button">Theme</button>
  </div>
</header>
<section class="metrics" id="metrics"></section>
<nav class="tabs" id="tabs">
  <button data-tab="graph" class="active" type="button">Topology &amp; Inspector <span class="tab-count" id="cnt-graph">0</span></button>
  <button data-tab="routes" type="button">Routes, WS &amp; Contracts <span class="tab-count" id="cnt-routes">0</span></button>
  <button data-tab="events" type="button">Events, Queues &amp; Sagas <span class="tab-count" id="cnt-events">0</span></button>
  <button data-tab="doctor" type="button">Doctor &amp; Health <span class="tab-count" id="cnt-doctor">0</span></button>
  <button data-tab="mermaid" type="button">Specs (Mermaid · DOT · JSON)</button>
  <button data-tab="live" class="hidden" id="live-tab-btn" type="button">Live Runtime</button>
</nav>
<main>
  <section id="tab-graph" class="split">
    <div class="stack">
      <div class="card">
        <div class="toolbar-row">
          <div>
            <h3 style="margin:0">Interactive Dependency Canvas</h3>
            <span class="muted">Click any node in the graph or module grid below to inspect dependencies and blast radius.</span>
          </div>
          <div class="chip-group">
            <button type="button" class="chip" id="zoom-out">-</button>
            <span class="pill" id="zoom-label">100%</span>
            <button type="button" class="chip" id="zoom-in">+</button>
            <button type="button" class="chip" id="zoom-reset">Reset</button>
          </div>
        </div>
        <div id="graph-canvas" class="canvas-wrap scroll-min"></div>
      </div>
      <div class="card">
        <div class="toolbar-row">
          <h3 style="margin:0">Modules &amp; Providers</h3>
          <div class="chip-group" id="scope-filters"></div>
        </div>
        <div id="graph-modules" class="graph-grid"></div>
      </div>
    </div>
    <aside class="card sticky-aside scroll-min" id="inspector"></aside>
  </section>
  <section id="tab-routes" class="card scroll-min hidden"></section>
  <section id="tab-events" class="card scroll-min hidden"></section>
  <section id="tab-doctor" class="card scroll-min hidden"></section>
  <section id="tab-mermaid" class="card scroll-min hidden"></section>
  <section id="tab-live" class="card scroll-min hidden"></section>
</main>
<script id="lattice-data" type="application/json">${payload}</script>
<script>
(() => {
  const data = JSON.parse(document.getElementById("lattice-data").textContent || "{}");
  let state = {
    tab: "graph",
    query: "",
    internal: false,
    scopeFilter: "all",
    specView: "mermaid",
    zoom: 1,
    selectedId: null,
    liveState: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  try {
    const savedTheme = localStorage.getItem("lattice-devtools-theme");
    if (savedTheme === "light" || savedTheme === "dark") {
      document.documentElement.setAttribute("data-theme", savedTheme);
    }
  } catch {}

  $("root-pill").textContent = "root: " + (data.graph?.root ?? "app");
  if (data.liveApiBase) {
    $("live-pill").classList.remove("hidden");
    $("refresh-btn").classList.remove("hidden");
    $("live-tab-btn").classList.remove("hidden");
  }

  $("theme-btn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("lattice-devtools-theme", next); } catch {}
  });

  $("search").addEventListener("input", (e) => { state.query = e.target.value.toLowerCase(); render(); });
  $("toggle-internal").addEventListener("change", (e) => { state.internal = e.target.checked; render(); });
  $("refresh-btn").addEventListener("click", () => { void pollLive(); });
  $("zoom-in").addEventListener("click", () => { state.zoom = Math.min(1.6, +(state.zoom + 0.15).toFixed(2)); renderCanvas(); });
  $("zoom-out").addEventListener("click", () => { state.zoom = Math.max(0.65, +(state.zoom - 0.15).toFixed(2)); renderCanvas(); });
  $("zoom-reset").addEventListener("click", () => { state.zoom = 1; renderCanvas(); });

  function setTab(nextTab) {
    state.tab = nextTab;
    for (const el of document.querySelectorAll("#tabs button")) el.classList.toggle("active", el.dataset.tab === nextTab);
    for (const id of ["graph", "routes", "events", "doctor", "mermaid", "live"]) {
      $("tab-" + id).classList.toggle("hidden", state.tab !== id);
    }
  }

  $("tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    setTab(btn.dataset.tab);
  });

  function filteredGraph() {
    const g = data.graph || { modules: [], providers: [], routes: [], events: [], workflows: [], queues: [], dependencies: [] };
    if (state.internal) return g;
    const modules = (g.modules || []).filter((m) => !m.internal);
    const modIds = new Set(modules.map((m) => m.id));
    return {
      ...g,
      modules,
      providers: (g.providers || []).filter((p) => modIds.has(p.module)),
      routes: (g.routes || []).filter((r) => modIds.has(r.module) || (r.path !== "/health" && !r.path.startsWith("/health/") && r.path !== "/openapi.json")),
    };
  }

  function dependentsOf(g, targetId) {
    const direct = new Map();
    for (const p of (g.providers || [])) {
      for (const dep of (p.dependencies || [])) {
        if (!direct.has(dep)) direct.set(dep, []);
        direct.get(dep).push(p);
      }
    }
    const seen = new Set([targetId]), q = [targetId], out = [];
    while (q.length) {
      const cur = q.shift();
      for (const dep of direct.get(cur) || []) {
        if (seen.has(dep.id)) continue;
        seen.add(dep.id); out.push(dep); q.push(dep.id);
      }
    }
    return out;
  }

  function renderCanvas() {
    const g = filteredGraph();
    const wrap = $("graph-canvas");
    $("zoom-label").textContent = Math.round(state.zoom * 100) + "%";

    const providers = g.providers || [];
    const routes = g.routes || [];
    const events = g.events || [];
    const workflows = g.workflows || [];
    const queues = g.queues || [];

    const col0 = providers.filter((p) => p.role !== "controller");
    const col1 = providers.filter((p) => p.role === "controller");
    const col2 = [
      ...routes.map((r) => ({ id: r.id, label: r.method + " " + r.path, sub: "route", kind: "route" })),
      ...events.map((e) => ({ id: e.id, label: e.name, sub: "event", kind: "event" })),
      ...workflows.map((w) => ({ id: w.id, label: w.name, sub: (w.steps || []).length + " steps", kind: "workflow" })),
      ...queues.map((qu) => ({ id: qu.id, label: qu.name, sub: qu.workers + " workers", kind: "queue" })),
    ];

    const cols = [
      col0.map((p) => ({ id: p.id, label: p.name, sub: p.scope + (p.variantOf ? " @" + p.variantOf : ""), kind: "provider" })),
      col1.map((c) => ({ id: c.id, label: c.name, sub: "controller", kind: "controller" })),
      col2,
    ];

    const maxRows = Math.max(1, ...cols.map((c) => c.length));
    const width = 880;
    const height = Math.max(240, maxRows * 56 + 44);
    const colX = [36, 326, 616];
    const nodeW = 224;
    const nodeH = 40;
    const pos = new Map();

    cols.forEach((items, ci) => {
      const gap = Math.max(50, (height - 32) / Math.max(1, items.length));
      items.forEach((item, ri) => {
        pos.set(item.id, { ...item, x: colX[ci], y: 18 + ri * gap });
      });
    });

    const selected = state.selectedId;
    const blastIds = selected ? new Set(dependentsOf(data.graph, selected).map((d) => d.id)) : new Set();
    const depsOfSel = selected ? new Set((data.graph.providers.find((p) => p.id === selected)?.dependencies || [])) : new Set();

    const edges = [];
    for (const e of (data.graph.dependencies || [])) {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) continue;
      const hit = selected && (e.from === selected || e.to === selected);
      const x1 = a.x + nodeW;
      const y1 = a.y + nodeH / 2;
      const x2 = b.x;
      const y2 = b.y + nodeH / 2;
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
      const d = "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + "," + (x2 - dx) + " " + y2 + "," + x2 + " " + y2;
      edges.push(
        '<path d="' + d + '" fill="none" stroke="' + (hit ? "var(--accent-bright)" : "var(--line)") + '" stroke-width="' + (hit ? 2 : 1.2) + '" stroke-opacity="' + (hit ? 0.95 : 0.7) + '" />'
      );
    }

    const colTitles = [
      { x: colX[0], text: "SERVICES & PROVIDERS (" + cols[0].length + ")" },
      { x: colX[1], text: "CONTROLLERS (" + cols[1].length + ")" },
      { x: colX[2], text: "HTTP · WS · EVENTS · SAGAS (" + cols[2].length + ")" },
    ];

    const nodesSvg = [];
    for (const n of pos.values()) {
      const isSel = selected === n.id;
      const isRelated = isSel || blastIds.has(n.id) || depsOfSel.has(n.id);
      const dimmed = selected && !isRelated ? 'opacity="0.42"' : "";
      const fill = isSel ? "rgba(16,185,129,0.22)" : isRelated && selected ? "rgba(52,211,153,0.1)" : "var(--panel)";
      const stroke = isSel ? "var(--accent-bright)" : isRelated && selected ? "var(--accent)" : "var(--line)";
      nodesSvg.push(
        '<g class="svg-node" data-node-id="' + esc(n.id) + '" ' + dimmed + '>' +
          '<rect x="' + n.x + '" y="' + n.y + '" width="' + nodeW + '" height="' + nodeH + '" rx="8" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (isSel ? 1.8 : 1.1) + '" />' +
          '<text x="' + (n.x + 11) + '" y="' + (n.y + 17) + '" fill="var(--ink)" font-family="var(--mono)" font-size="11.5" font-weight="600">' + esc(n.label.length > 26 ? n.label.slice(0, 25) + "…" : n.label) + '</text>' +
          '<text x="' + (n.x + 11) + '" y="' + (n.y + 31) + '" fill="var(--muted)" font-family="var(--mono)" font-size="9.5">' + esc(n.sub) + '</text>' +
        '</g>'
      );
    }

    const scaledW = Math.round(width * state.zoom);
    const scaledH = Math.round(height * state.zoom);
    wrap.innerHTML =
      '<svg width="' + scaledW + '" height="' + scaledH + '" viewBox="0 0 ' + width + ' ' + height + '">' +
      colTitles.map((t) => '<text x="' + t.x + '" y="12" fill="var(--faint)" font-family="var(--mono)" font-size="9" letter-spacing="0.08em">' + esc(t.text) + '</text>').join("") +
      edges.join("") + nodesSvg.join("") + '</svg>';

    for (const el of wrap.querySelectorAll("[data-node-id]")) {
      el.addEventListener("click", () => {
        const hit = data.graph.providers.find((p) => p.id === el.dataset.nodeId);
        if (hit) {
          state.selectedId = hit.id;
          render();
        }
      });
    }
  }

  function methodClass(method) {
    const m = String(method || "GET").toLowerCase();
    return "method-" + (["get", "post", "put", "patch", "delete", "ws"].includes(m) ? m : "get");
  }

  function render() {
    const g = filteredGraph();
    const q = state.query;
    const allEdges = data.graph?.dependencies || [];
    const findings = data.findings || [];

    const metrics = [
      ["Modules", g.modules.length, "Graph IR"],
      ["Providers", g.providers.length, "5 scopes"],
      ["HTTP & WS", g.routes.length, g.routes.filter((r) => r.method === "WS").length + " sockets"],
      ["Events", (g.events || []).length, "typed contracts"],
      ["Sagas", (g.workflows || []).length, "compensating"],
      ["Queues", (g.queues || []).length, "concurrent"],
      ["Edges", allEdges.length, "DAG links"],
      ["Doctor", findings.length, findings.some((f) => f.severity === "warning" || f.severity === "error") ? "check warnings" : "0 warnings"],
    ];
    $("metrics").innerHTML = metrics.map(([k, v, sub]) =>
      '<div class="metric"><div class="label">' + esc(k) + '</div><div class="row"><div class="value">' + esc(v) + '</div><div class="sub">' + esc(sub) + '</div></div></div>'
    ).join("");

    $("cnt-graph").textContent = String(g.providers.length);
    $("cnt-routes").textContent = String(g.routes.length);
    $("cnt-events").textContent = String((g.events || []).length + (g.workflows || []).length + (g.queues || []).length);
    $("cnt-doctor").textContent = String(findings.length);

    const scopes = ["all", "singleton", "tenant", "scoped", "request", "transient"];
    $("scope-filters").innerHTML = scopes.map((sc) =>
      '<button type="button" class="chip ' + (state.scopeFilter === sc ? "active" : "") + '" data-scope="' + sc + '">' + sc + '</button>'
    ).join("");
    for (const el of $("scope-filters").querySelectorAll("[data-scope]")) {
      el.addEventListener("click", () => { state.scopeFilter = el.dataset.scope; render(); });
    }

    renderCanvas();

    // Module cards
    $("graph-modules").innerHTML = g.modules
      .filter((m) => !q || m.name.toLowerCase().includes(q) || g.providers.some((p) => p.module === m.id && p.name.toLowerCase().includes(q)))
      .map((m) => {
        const providers = g.providers.filter((p) =>
          p.module === m.id &&
          (state.scopeFilter === "all" || p.scope === state.scopeFilter) &&
          (!q || p.name.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
        );
        return '<div class="module-box"><div class="module-title"><span>' + esc(m.name) + '</span><span class="badge emerald">' + providers.length + '</span></div>' +
          (providers.length
            ? providers.map((p) =>
                '<div class="node-row ' + (state.selectedId === p.id ? "selected" : "") + '" data-node-id="' + esc(p.id) + '">' +
                '<div><strong>' + esc(p.name) + '</strong></div>' +
                '<div class="muted">' + esc(p.role) + ' · ' + esc(p.scope) + ' · ' + esc(p.visibility) + (p.variantOf ? " · @" + esc(p.variantOf) : "") + '</div></div>'
              ).join("")
            : '<div class="muted">No matching providers</div>') +
        '</div>';
      }).join("");

    for (const el of $("graph-modules").querySelectorAll("[data-node-id]")) {
      el.addEventListener("click", () => { state.selectedId = el.dataset.nodeId; render(); });
    }

    // Inspector drawer
    const selected = data.graph.providers.find((p) => p.id === state.selectedId);
    if (selected) {
      const blast = dependentsOf(data.graph, selected.id);
      const handledRoutes = (data.graph.routes || []).filter((r) => r.controller === selected.id);
      const consumedEvents = (data.graph.dependencies || []).filter((e) => e.from === selected.id && e.kind === "consumes");
      $("inspector").innerHTML =
        '<div class="toolbar-row" style="margin-bottom:6px"><h3 style="margin:0">' + esc(selected.name) + '</h3><button type="button" class="chip" id="clear-ins">Overview</button></div>' +
        '<p class="muted" style="margin-top:0"><code>' + esc(selected.id) + '</code></p>' +
        '<p style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<span class="badge emerald">' + esc(selected.scope) + '</span>' +
          '<span class="badge">' + esc(selected.visibility) + '</span>' +
          '<span class="badge">' + esc(selected.role) + '</span>' +
          (selected.variantOf ? '<span class="badge info">@' + esc(selected.variantOf) + '</span>' : '') +
        '</p>' +
        (selected.variants ? '<h4>Tenant Variants</h4><pre>' + esc(JSON.stringify(selected.variants, null, 2)) + '</pre>' : '') +
        '<h4>Direct Dependencies (' + selected.dependencies.length + ')</h4>' +
        (selected.dependencies.length ? '<ul class="clean">' + selected.dependencies.map((d) => '<li><button class="jump-link" data-jump="' + esc(d) + '">' + esc(d) + '</button></li>').join("") + '</ul>' : '<p class="muted">Zero injected dependencies</p>') +
        '<h4>Blast Radius (' + blast.length + ' downstream)</h4>' +
        (blast.length ? '<ul class="clean">' + blast.map((d) => '<li><button class="jump-link" data-jump="' + esc(d.id) + '">' + esc(d.id) + ' <span class="muted">(' + esc(d.scope) + ')</span></button></li>').join("") + '</ul>' : '<p class="muted">Leaf node (0 downstream dependents)</p>') +
        (handledRoutes.length ? '<h4>Handled Routes (' + handledRoutes.length + ')</h4><ul class="clean">' + handledRoutes.map((r) => '<li><span class="badge ' + methodClass(r.method) + '">' + esc(r.method) + '</span> <code>' + esc(r.path) + '</code></li>').join("") + '</ul>' : '') +
        (consumedEvents.length ? '<h4>Consumed Events (' + consumedEvents.length + ')</h4><ul class="clean">' + consumedEvents.map((e) => '<li><code>' + esc(e.to) + '</code></li>').join("") + '</ul>' : '');
      $("clear-ins").addEventListener("click", () => { state.selectedId = null; render(); });
      for (const jl of $("inspector").querySelectorAll("[data-jump]")) {
        jl.addEventListener("click", () => { state.selectedId = jl.dataset.jump; render(); });
      }
    } else {
      const topHubs = [...g.providers]
        .map((p) => ({ p, blast: dependentsOf(data.graph, p.id).length }))
        .sort((a, b) => b.blast - a.blast)
        .slice(0, 6);
      $("inspector").innerHTML =
        '<h3>Architecture Overview</h3>' +
        '<p class="muted">Select any node on the canvas or grid to inspect exact DI edges and transitive blast radius.</p>' +
        '<h4>Highest Blast-Radius Nodes</h4>' +
        '<ul class="clean">' +
        topHubs.map(({ p, blast }) =>
          '<li class="kv-row"><button class="jump-link" data-jump="' + esc(p.id) + '">' + esc(p.name) + '</button><span class="badge emerald">' + blast + ' dependents</span></li>'
        ).join("") +
        '</ul>' +
        '<h4>Active Diagnostics Summary</h4>' +
        '<p class="muted">Warnings: <strong>' + findings.filter((f) => f.severity === "warning" || f.severity === "error").length + '</strong> · Advisory notes: <strong>' + findings.filter((f) => f.severity === "info").length + '</strong></p>';
      for (const jl of $("inspector").querySelectorAll("[data-jump]")) {
        jl.addEventListener("click", () => { state.selectedId = jl.dataset.jump; render(); });
      }
    }

    // Routes, WS & Contracts
    const routes = g.routes.filter((r) => !q || r.path.toLowerCase().includes(q) || r.method.toLowerCase().includes(q));
    const httpRoutes = routes.filter((r) => r.method !== "WS");
    const wsRoutes = routes.filter((r) => r.method === "WS");
    const contractsSet = new Set();
    for (const r of routes) {
      for (const val of Object.values(r.contracts || {})) {
        if (typeof val === "string") contractsSet.add(val);
      }
    }

    $("tab-routes").innerHTML =
      '<h3>HTTP Endpoints (' + httpRoutes.length + ')</h3>' +
      (httpRoutes.length
        ? '<table><thead><tr><th>Method</th><th>Path</th><th>Module</th><th>Handler</th><th>Contracts (Params / Body / Response)</th></tr></thead><tbody>' +
          httpRoutes.map((r) =>
            '<tr><td><span class="badge ' + methodClass(r.method) + '">' + esc(r.method) + '</span></td>' +
            '<td><code>' + esc(r.path) + '</code></td>' +
            '<td><span class="badge">' + esc(String(r.module).replace(/^module:/, "")) + '</span></td>' +
            '<td><code>' + esc((r.controller ? r.controller.split("/").pop() + "." : "") + r.handler) + '</code></td>' +
            '<td>' + Object.entries(r.contracts || {}).map(([k, v]) => '<span class="badge emerald" style="margin-right:4px">' + esc(k) + ': ' + esc(v) + '</span>').join("") + '</td></tr>'
          ).join("") + '</tbody></table>'
        : '<p class="muted">No HTTP endpoints match filter.</p>') +
      '<h3 style="margin-top:22px">WebSocket Channels (' + wsRoutes.length + ')</h3>' +
      (wsRoutes.length
        ? '<table><thead><tr><th>Protocol</th><th>Channel Path</th><th>Module</th><th>Handler</th></tr></thead><tbody>' +
          wsRoutes.map((r) => '<tr><td><span class="badge method-ws">WS</span></td><td><code>' + esc(r.path) + '</code></td><td><span class="badge">' + esc(String(r.module).replace(/^module:/, "")) + '</span></td><td><code>' + esc(r.handler) + '</code></td></tr>').join("") +
          '</tbody></table>'
        : '<p class="muted">No WebSocket channels registered.</p>') +
      '<h3 style="margin-top:22px">Referenced DTO Contracts (' + contractsSet.size + ')</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' + Array.from(contractsSet).map((dtoName) => '<span class="badge emerald">' + esc(dtoName) + '</span>').join("") + '</div>';

    // Events, Queues & Sagas
    const evs = (g.events || []).filter((e) => !q || e.name.toLowerCase().includes(q));
    const wfs = (g.workflows || []).filter((w) => !q || w.name.toLowerCase().includes(q));
    const qs = (g.queues || []).filter((qu) => !q || qu.name.toLowerCase().includes(q));
    $("tab-events").innerHTML =
      '<h3>Domain Events (' + evs.length + ')</h3>' +
      (evs.length
        ? '<table><thead><tr><th>Event</th><th>Status</th><th>Consumers</th></tr></thead><tbody>' +
          evs.map((ev) => {
            const wired = (ev.consumers || []).length > 0;
            return '<tr><td><code>' + esc(ev.name) + '</code></td><td><span class="badge ' + (wired ? "emerald" : "info") + '">' + (wired ? "wired" : "outbox / external") + '</span></td><td><code>' + esc((ev.consumers || []).join(", ") || "none") + '</code></td></tr>';
          }).join("") + '</tbody></table>'
        : '<p class="muted">No events registered.</p>') +
      '<h3 style="margin-top:22px">Compensating Saga Workflows (' + wfs.length + ')</h3>' +
      (wfs.length
        ? '<div class="saga-grid">' + wfs.map((w) =>
            '<div class="saga-card"><div class="toolbar-row" style="margin-bottom:6px"><strong><code>' + esc(w.name) + '</code></strong><span class="badge emerald">trigger: ' + esc(w.trigger || "manual") + '</span></div>' +
            '<div class="saga-steps">' + (w.steps || []).map((st, idx) => (idx > 0 ? '<span class="saga-arrow">-></span>' : '') + '<span class="badge">' + (idx + 1) + '. ' + esc(st) + '</span>').join("") + '</div></div>'
          ).join("") + '</div>'
        : '<p class="muted">No workflows registered.</p>') +
      '<h3 style="margin-top:22px">Background Job Queues (' + qs.length + ')</h3>' +
      (qs.length
        ? '<table><thead><tr><th>Queue</th><th>Workers</th><th>Concurrency Model</th></tr></thead><tbody>' +
          qs.map((qu) => '<tr><td><code>' + esc(qu.name) + '</code></td><td><span class="badge emerald">' + esc(qu.workers) + ' worker(s)</span></td><td class="muted">Async queue worker pool</td></tr>').join("") +
          '</tbody></table>'
        : '<p class="muted">No queues registered.</p>');

    // Doctor & Health
    const warnCount = findings.filter((f) => f.severity === "warning").length;
    const errCount = findings.filter((f) => f.severity === "error").length;
    const infoCount = findings.filter((f) => f.severity === "info").length;
    $("tab-doctor").innerHTML =
      '<div class="toolbar-row"><h3 style="margin:0">Graph Doctor Diagnostics</h3><div class="chip-group">' +
      '<span class="badge error">' + errCount + ' errors</span>' +
      '<span class="badge warning">' + warnCount + ' warnings</span>' +
      '<span class="badge info">' + infoCount + ' advisories</span></div></div>' +
      (findings.length === 0
        ? '<p><span class="badge ok">CLEAN</span> Zero architectural advisories detected by <code>runDoctor</code>.</p>'
        : '<table><thead><tr><th>Severity</th><th>Rule</th><th>Diagnostic &amp; Location</th><th>Recommended Fix</th></tr></thead><tbody>' +
          findings.map((f) =>
            '<tr><td><span class="badge ' + esc(f.severity) + '">' + esc(f.severity) + '</span></td>' +
            '<td><code>' + esc(f.rule) + '</code></td>' +
            '<td><div>' + esc(f.message) + '</div><div class="muted"><code>' + esc(f.location) + '</code></div></td>' +
            '<td class="muted">' + esc(f.fix) + '</td></tr>'
          ).join("") + '</tbody></table>');

    // Specs (Mermaid, DOT, JSON)
    const specContent = state.specView === "mermaid"
      ? (data.mermaid || "")
      : state.specView === "dot"
        ? (data.dot || "")
        : JSON.stringify(data.graph, null, 2);

    $("tab-mermaid").innerHTML =
      '<div class="toolbar-row">' +
        '<div class="chip-group" id="spec-switches">' +
          '<button type="button" class="chip ' + (state.specView === "mermaid" ? "active" : "") + '" data-spec="mermaid">Mermaid (graph TD)</button>' +
          '<button type="button" class="chip ' + (state.specView === "dot" ? "active" : "") + '" data-spec="dot">Graphviz DOT</button>' +
          '<button type="button" class="chip ' + (state.specView === "json" ? "active" : "") + '" data-spec="json">ApplicationGraph JSON</button>' +
        '</div>' +
        '<button type="button" id="copy-spec">Copy ' + esc(state.specView.toUpperCase()) + '</button>' +
      '</div>' +
      '<pre class="scroll-min">' + esc(specContent) + '</pre>';

    for (const el of $("spec-switches").querySelectorAll("[data-spec]")) {
      el.addEventListener("click", () => { state.specView = el.dataset.spec; render(); });
    }
    $("copy-spec").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(specContent);
        $("copy-spec").textContent = "Copied!";
        setTimeout(() => { $("copy-spec").textContent = "Copy " + state.specView.toUpperCase(); }, 1500);
      } catch {}
    });

    // Live Runtime Telemetry
    if (state.liveState !== null) {
      const s = state.liveState;
      const proc = s.process || {};
      const aot = s.aotManifest || null;
      const artifacts = s.artifacts || [];
      $("tab-live").innerHTML =
        '<div class="toolbar-row"><h3 style="margin:0">Live Runtime &amp; Build Artifacts</h3><span class="badge emerald">Updated: ' + esc(s.timestamp || "") + '</span></div>' +
        '<div class="live-grid">' +
          '<div class="saga-card"><h4 style="margin-top:0">Project &amp; Process</h4>' +
            '<div class="kv-row"><span>Package</span><span>' + esc(s.project || "-") + ' v' + esc(s.version || "0.0.0") + '</span></div>' +
            '<div class="kv-row"><span>Node</span><span>' + esc(proc.nodeVersion || "-") + ' (' + esc(proc.arch || "") + ')</span></div>' +
            '<div class="kv-row"><span>RSS / Heap</span><span>' + esc(proc.rssMb ?? "-") + ' MB / ' + esc(proc.heapUsedMb ?? "-") + ' MB</span></div>' +
            '<div class="kv-row"><span>Uptime / PID</span><span>' + esc(proc.uptimeSec ?? 0) + 's · PID ' + esc(proc.pid ?? "-") + '</span></div>' +
          '</div>' +
          '<div class="saga-card"><h4 style="margin-top:0">AOT Static Manifest</h4>' +
            (aot
              ? '<div class="kv-row"><span>Checksum</span><span><code>' + esc(String(aot.checksum || "").slice(0, 18)) + '…</code></span></div>' +
                '<div class="kv-row"><span>Root</span><span>' + esc(aot.root || "") + '</span></div>' +
                '<div class="kv-row"><span>Bootstrap Order</span><span>' + esc((aot.order || []).length) + ' stages</span></div>' +
                '<div class="kv-row"><span>Providers Mapped</span><span>' + esc(Object.keys(aot.providers || {}).length) + '</span></div>'
              : '<p class="muted">Run <code>lattice build --static</code> to generate <code>dist/aot.manifest.json</code>.</p>') +
          '</div>' +
          '<div class="saga-card"><h4 style="margin-top:0">Emitted Dist Artifacts</h4>' +
            (artifacts.length
              ? artifacts.map((a) => '<div class="kv-row"><span><code>' + esc(a.file) + '</code></span><span class="badge emerald">' + esc(a.bytes) + ' B</span></div>').join("")
              : '<p class="muted">No built artifacts detected in dist/.</p>') +
          '</div>' +
        '</div>' +
        (aot && aot.order && aot.order.length
          ? '<h4>AOT Deterministic Topological Bootstrap Order</h4><div class="saga-steps" style="margin-bottom:16px">' +
            aot.order.map((node, idx) => (idx > 0 ? '<span class="saga-arrow">-></span>' : '') + '<span class="badge emerald">' + (idx + 1) + '. ' + esc(String(node).replace(/^provider:/, "")) + '</span>').join("") + '</div>'
          : '') +
        '<h4>Raw Live State Payload</h4>' +
        '<pre class="scroll-min">' + esc(JSON.stringify(s, null, 2)) + '</pre>';
    }
  }

  async function pollLive() {
    if (!data.liveApiBase) return;
    try {
      const [graphRes, doctorRes, stateRes] = await Promise.all([
        fetch(data.liveApiBase + "/graph").then((r) => r.json()),
        fetch(data.liveApiBase + "/doctor").then((r) => r.json()),
        fetch(data.liveApiBase + "/state").then((r) => r.json()),
      ]);
      data.graph = graphRes;
      data.findings = doctorRes;
      state.liveState = stateRes;
      render();
    } catch {
      // Keep last known snapshot when server restarts in dev mode.
    }
  }

  render();
  if (data.liveApiBase) {
    void pollLive();
    setInterval(pollLive, 3000);
  }
})();
</script>
</body>
</html>`
}

/**
 * Creates a Node HTTP request handler mounting the Devtools SPA and JSON inspection API
 * (`/__lattice/api/{graph,doctor,state,mermaid,dot}`).
 */
export function createDevtoolsHandler(
  options: DevtoolsServerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const basePath = normalizePrefix(options.basePath ?? "/__lattice")
  const apiBase = `${basePath}/api`

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawUrl = req.url ?? "/"
    const pathname = rawUrl.split("?")[0] ?? "/"

    if (pathname === "/" || pathname === basePath || pathname === `${basePath}/`) {
      const graph = normalizeGraph(await options.getGraph())
      const html = renderDevtoolsHtml(graph, {
        ...(options.title === undefined ? {} : { title: options.title }),
        findings: runDoctor(graph),
        liveApiBase: apiBase,
      })
      send(res, 200, "text/html; charset=utf-8", html)
      return
    }

    if (pathname === `${apiBase}/graph`) {
      const graph = normalizeGraph(await options.getGraph())
      send(res, 200, "application/json; charset=utf-8", JSON.stringify(graph, null, 2))
      return
    }

    if (pathname === `${apiBase}/doctor`) {
      const graph = normalizeGraph(await options.getGraph())
      send(res, 200, "application/json; charset=utf-8", JSON.stringify(runDoctor(graph), null, 2))
      return
    }

    if (pathname === `${apiBase}/mermaid`) {
      const graph = normalizeGraph(await options.getGraph())
      send(res, 200, "text/plain; charset=utf-8", renderGraphMermaid(graph))
      return
    }

    if (pathname === `${apiBase}/dot`) {
      const graph = normalizeGraph(await options.getGraph())
      send(res, 200, "text/plain; charset=utf-8", renderGraphDot(graph))
      return
    }

    if (pathname === `${apiBase}/state`) {
      const state =
        options.getState === undefined
          ? { status: "static", timestamp: new Date().toISOString() }
          : await options.getState()
      send(res, 200, "application/json; charset=utf-8", JSON.stringify(state, null, 2))
      return
    }

    send(res, 404, "application/json; charset=utf-8", JSON.stringify({ error: "Not Found" }))
  }
}

function send(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.statusCode = status
  res.setHeader("content-type", contentType)
  res.setHeader("content-length", Buffer.byteLength(body))
  res.end(body)
}

function normalizePrefix(prefix: string): string {
  const trimmed = prefix.replace(/\/+$/, "")
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}
