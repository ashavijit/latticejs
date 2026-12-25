import type { IncomingMessage, ServerResponse } from "node:http"
import { type ApplicationGraph, normalizeGraph } from "@latticejs/core"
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
  const title = options.title ?? `LatticeJS Devtools — ${normalized.root}`
  const payload = safeJsonForScript({
    graph: normalized,
    findings,
    mermaid,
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
  :root {
    --bg: #0b0d12;
    --panel: #131722;
    --panel-2: #191f2e;
    --line: #273044;
    --ink: #e8edf7;
    --muted: #93a1be;
    --accent: #6ee7b7;
    --accent-2: #60a5fa;
    --warn: #fbbf24;
    --info: #38bdf8;
    --err: #f87171;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  [data-theme="light"] {
    --bg: #f6f8fb;
    --panel: #ffffff;
    --panel-2: #eef2f7;
    --line: #d4dce8;
    --ink: #111827;
    --muted: #526077;
    --accent: #059669;
    --accent-2: #2563eb;
    --warn: #d97706;
    --info: #0284c7;
    --err: #dc2626;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: var(--sans); background: var(--bg); color: var(--ink); }
  header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 14px 20px; border-bottom: 1px solid var(--line); background: var(--panel);
    position: sticky; top: 0; z-index: 10;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
  .pill { font-family: var(--mono); font-size: 11px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .pill.live { color: var(--accent); border-color: var(--accent); }
  .controls { display: flex; gap: 8px; align-items: center; }
  button, input {
    font-family: inherit; font-size: 13px; border-radius: 6px; border: 1px solid var(--line);
    background: var(--panel-2); color: var(--ink); padding: 6px 10px;
  }
  button { cursor: pointer; }
  button:hover { border-color: var(--accent-2); }
  button.active { background: var(--accent-2); color: #fff; border-color: var(--accent-2); }
  .metrics {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 10px; padding: 14px 20px; border-bottom: 1px solid var(--line);
  }
  .metric { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; }
  .metric .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .metric .value { font-size: 22px; font-weight: 700; margin-top: 4px; font-family: var(--mono); }
  nav.tabs { display: flex; gap: 6px; padding: 10px 20px; border-bottom: 1px solid var(--line); background: var(--panel); flex-wrap: wrap; }
  main { padding: 18px 20px; max-width: 1440px; margin: 0 auto; }
  .split { display: grid; grid-template-columns: 1fr 340px; gap: 16px; }
  @media (max-width: 960px) { .split { grid-template-columns: 1fr; } }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px; overflow: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  code, pre { font-family: var(--mono); font-size: 12px; }
  pre { background: var(--panel-2); padding: 12px; border-radius: 6px; overflow: auto; margin: 0; }
  .badge { display: inline-block; font-family: var(--mono); font-size: 11px; padding: 2px 6px; border-radius: 4px; border: 1px solid var(--line); }
  .badge.warning { color: var(--warn); border-color: var(--warn); }
  .badge.info { color: var(--info); border-color: var(--info); }
  .badge.ok { color: var(--accent); border-color: var(--accent); }
  .node-row { padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; margin-bottom: 8px; cursor: pointer; background: var(--panel-2); }
  .node-row:hover, .node-row.selected { border-color: var(--accent); }
  .graph-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .module-box { border: 1px solid var(--line); border-radius: 8px; padding: 12px; background: var(--panel-2); }
  .module-title { font-weight: 700; font-size: 14px; margin-bottom: 8px; display: flex; justify-content: space-between; }
  .muted { color: var(--muted); font-size: 12px; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span>LatticeJS Devtools</span>
    <span class="pill" id="root-pill"></span>
    <span class="pill hidden" id="live-pill">LIVE</span>
  </div>
  <div class="controls">
    <input id="search" type="search" placeholder="Filter nodes, routes, events..." />
    <label class="muted"><input id="toggle-internal" type="checkbox" /> internal</label>
    <button id="theme-btn" type="button">Theme</button>
  </div>
</header>
<section class="metrics" id="metrics"></section>
<nav class="tabs" id="tabs">
  <button data-tab="graph" class="active" type="button">Graph &amp; Blast Radius</button>
  <button data-tab="routes" type="button">Routes &amp; Contracts</button>
  <button data-tab="events" type="button">Events, Queues &amp; Workflows</button>
  <button data-tab="doctor" type="button">Doctor</button>
  <button data-tab="mermaid" type="button">Mermaid &amp; JSON</button>
  <button data-tab="live" class="hidden" id="live-tab-btn" type="button">Live Runtime</button>
</nav>
<main>
  <section id="tab-graph" class="split">
    <div class="card"><div id="graph-modules" class="graph-grid"></div></div>
    <aside class="card" id="inspector">
      <div class="muted">Select any provider or module to inspect dependencies and blast radius.</div>
    </aside>
  </section>
  <section id="tab-routes" class="card hidden"></section>
  <section id="tab-events" class="card hidden"></section>
  <section id="tab-doctor" class="card hidden"></section>
  <section id="tab-mermaid" class="card hidden"></section>
  <section id="tab-live" class="card hidden"></section>
</main>
<script id="lattice-data" type="application/json">${payload}</script>
<script>
(() => {
  const data = JSON.parse(document.getElementById("lattice-data").textContent || "{}");
  let state = { tab: "graph", query: "", internal: false, selectedId: null, liveState: null };

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  $("root-pill").textContent = "root: " + (data.graph?.root ?? "app");
  if (data.liveApiBase) {
    $("live-pill").classList.remove("hidden");
    $("live-tab-btn").classList.remove("hidden");
  }

  $("theme-btn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
  });

  $("search").addEventListener("input", (e) => { state.query = e.target.value.toLowerCase(); render(); });
  $("toggle-internal").addEventListener("change", (e) => { state.internal = e.target.checked; render(); });
  $("tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    state.tab = btn.dataset.tab;
    for (const el of document.querySelectorAll("#tabs button")) el.classList.toggle("active", el === btn);
    for (const id of ["graph", "routes", "events", "doctor", "mermaid", "live"]) {
      $("tab-" + id).classList.toggle("hidden", state.tab !== id);
    }
  });

  function filteredGraph() {
    const g = data.graph;
    if (state.internal) return g;
    const modules = g.modules.filter((m) => !m.internal);
    const modIds = new Set(modules.map((m) => m.id));
    return {
      ...g,
      modules,
      providers: g.providers.filter((p) => modIds.has(p.module)),
      routes: g.routes.filter((r) => modIds.has(r.module) || (r.path !== "/health" && !r.path.startsWith("/health/") && r.path !== "/openapi.json")),
    };
  }

  function dependentsOf(g, targetId) {
    const direct = new Map();
    for (const p of g.providers) {
      for (const dep of p.dependencies || []) {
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

  function render() {
    const g = filteredGraph();
    const q = state.query;
    const metrics = [
      ["Modules", g.modules.length],
      ["Providers", g.providers.length],
      ["Routes", g.routes.length],
      ["Events", (g.events || []).length],
      ["Workflows", (g.workflows || []).length],
      ["Queues", (g.queues || []).length],
      ["Doctor", (data.findings || []).length],
    ];
    $("metrics").innerHTML = metrics.map(([k, v]) => '<div class="metric"><div class="label">' + esc(k) + '</div><div class="value">' + esc(v) + '</div></div>').join("");

    // Graph modules
    $("graph-modules").innerHTML = g.modules
      .filter((m) => !q || m.name.toLowerCase().includes(q) || g.providers.some((p) => p.module === m.id && p.name.toLowerCase().includes(q)))
      .map((m) => {
        const providers = g.providers.filter((p) => p.module === m.id && (!q || p.name.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)));
        return '<div class="module-box"><div class="module-title"><span>' + esc(m.name) + '</span><span class="badge">' + providers.length + '</span></div>' +
          providers.map((p) => '<div class="node-row ' + (state.selectedId === p.id ? "selected" : "") + '" data-node-id="' + esc(p.id) + '"><div><strong>' + esc(p.name) + '</strong></div><div class="muted">' + esc(p.role) + ' · ' + esc(p.scope) + ' · ' + esc(p.visibility) + (p.variantOf ? " · @" + esc(p.variantOf) : "") + '</div></div>').join("") +
        '</div>';
      }).join("");

    for (const el of document.querySelectorAll("[data-node-id]")) {
      el.addEventListener("click", () => { state.selectedId = el.dataset.nodeId; render(); });
    }

    const selected = g.providers.find((p) => p.id === state.selectedId);
    if (selected) {
      const blast = dependentsOf(data.graph, selected.id);
      $("inspector").innerHTML =
        '<h3>' + esc(selected.name) + '</h3>' +
        '<p class="muted"><code>' + esc(selected.id) + '</code></p>' +
        '<p><span class="badge">' + esc(selected.scope) + '</span> <span class="badge">' + esc(selected.visibility) + '</span> <span class="badge">' + esc(selected.kind) + '</span></p>' +
        '<h4>Dependencies (' + selected.dependencies.length + ')</h4>' +
        (selected.dependencies.length ? '<ul>' + selected.dependencies.map((d) => '<li><code>' + esc(d) + '</code></li>').join("") + '</ul>' : '<p class="muted">None</p>') +
        '<h4>Blast Radius (' + blast.length + ' dependents)</h4>' +
        (blast.length ? '<ul>' + blast.map((d) => '<li><code>' + esc(d.id) + '</code></li>').join("") + '</ul>' : '<p class="muted">Leaf node</p>');
    }

    // Routes
    const routes = g.routes.filter((r) => !q || r.path.toLowerCase().includes(q) || r.method.toLowerCase().includes(q));
    $("tab-routes").innerHTML = '<table><thead><tr><th>Method</th><th>Path</th><th>Handler</th><th>Contracts</th></tr></thead><tbody>' +
      routes.map((r) => '<tr><td><span class="badge">' + esc(r.method) + '</span></td><td><code>' + esc(r.path) + '</code></td><td>' + esc((r.controller ? r.controller.split("/").pop() + "." : "") + r.handler) + '</td><td><code>' + esc(JSON.stringify(r.contracts || {})) + '</code></td></tr>').join("") +
      '</tbody></table>';

    // Events, Queues & Workflows
    $("tab-events").innerHTML =
      '<h3>Events (' + (g.events || []).length + ')</h3>' +
      ((g.events || []).length ? '<table><thead><tr><th>Event</th><th>Consumers</th></tr></thead><tbody>' + g.events.map((ev) => '<tr><td><code>' + esc(ev.name) + '</code></td><td><code>' + esc((ev.consumers || []).join(", ") || "none") + '</code></td></tr>').join("") + '</tbody></table>' : '<p class="muted">No events registered.</p>') +
      '<h3 style="margin-top:16px">Workflows (' + (g.workflows || []).length + ')</h3>' +
      ((g.workflows || []).length ? '<table><thead><tr><th>Workflow</th><th>Trigger</th><th>Steps</th></tr></thead><tbody>' + g.workflows.map((w) => '<tr><td><code>' + esc(w.name) + '</code></td><td><code>' + esc(w.trigger || "manual") + '</code></td><td><code>' + esc((w.steps || []).join(" -> ")) + '</code></td></tr>').join("") + '</tbody></table>' : '<p class="muted">No workflows registered.</p>') +
      '<h3 style="margin-top:16px">Queues (' + (g.queues || []).length + ')</h3>' +
      ((g.queues || []).length ? '<table><thead><tr><th>Queue</th><th>Workers</th></tr></thead><tbody>' + g.queues.map((qu) => '<tr><td><code>' + esc(qu.name) + '</code></td><td>' + esc(qu.workers) + '</td></tr>').join("") + '</tbody></table>' : '<p class="muted">No queues registered.</p>');

    // Doctor
    const findings = data.findings || [];
    $("tab-doctor").innerHTML = findings.length === 0
      ? '<p><span class="badge ok">CLEAN</span> No advisory findings from <code>runDoctor</code>.</p>'
      : '<table><thead><tr><th>Severity</th><th>Rule</th><th>Message</th><th>Fix</th></tr></thead><tbody>' +
        findings.map((f) => '<tr><td><span class="badge ' + esc(f.severity) + '">' + esc(f.severity) + '</span></td><td><code>' + esc(f.rule) + '</code></td><td>' + esc(f.message) + '<div class="muted"><code>' + esc(f.location) + '</code></div></td><td>' + esc(f.fix) + '</td></tr>').join("") +
        '</tbody></table>';

    // Mermaid & JSON
    $("tab-mermaid").innerHTML = '<h3>Mermaid</h3><pre>' + esc(data.mermaid) + '</pre><h3 style="margin-top:16px">ApplicationGraph JSON</h3><pre>' + esc(JSON.stringify(data.graph, null, 2)) + '</pre>';

    if (state.liveState !== null) {
      $("tab-live").innerHTML = '<h3>Live Runtime Snapshot</h3><pre>' + esc(JSON.stringify(state.liveState, null, 2)) + '</pre>';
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
