import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import {
  type ApplicationGraph,
  type DependencyEdge,
  type EventNode,
  eventId,
  GRAPH_VERSION,
  type ModuleNode,
  moduleId,
  normalizeGraph,
  type ProviderNode,
  providerId,
  type QueueNode,
  queueId,
  type RouteNode,
  routeId,
  serializeGraph,
  type WorkflowNode,
  workflowId,
} from "@latticejs/core"
import * as ts from "typescript"

export interface SourceLocation {
  readonly file: string
  readonly line: number
  readonly column: number
}

export interface StaticDiagnostic {
  readonly code: string
  readonly severity: "error" | "warning" | "info"
  readonly message: string
  readonly fix: string
  readonly location?: SourceLocation
}

export interface StaticAnalysisOptions {
  /** Project root containing `src/` (or `sourceDir`). */
  root: string
  /** Source directory relative to `root`, or absolute. Defaults to `src`. */
  sourceDir?: string
  /** Optional explicit list of `.ts` files instead of scanning `sourceDir`. */
  files?: readonly string[]
  /** Root module name when inferred statically. Defaults to `"app"`. */
  rootModule?: string
}

export interface StaticAnalysisResult {
  readonly graph: ApplicationGraph
  readonly sourceMap: Readonly<Record<string, SourceLocation>>
  readonly diagnostics: readonly StaticDiagnostic[]
}

export type NodeOrigin = "static" | "runtime" | "both"

export interface ReconciledEntry {
  readonly id: string
  readonly collection: "modules" | "providers" | "routes" | "events" | "workflows" | "queues"
  readonly origin: NodeOrigin
}

export interface GraphReconciliation {
  readonly entries: readonly ReconciledEntry[]
  readonly onlyStatic: readonly string[]
  readonly onlyRuntime: readonly string[]
  readonly matched: readonly string[]
}

export interface ProviderPlanEntry {
  readonly id: string
  readonly name: string
  readonly module: string
  readonly scope: ProviderNode["scope"]
  readonly kind: ProviderNode["kind"]
  readonly dependencies: readonly string[]
  readonly exported: boolean
}

export interface AotManifest {
  readonly schemaVersion: 1
  readonly checksum: string
  readonly root: string
  readonly order: readonly string[]
  readonly providers: Readonly<Record<string, ProviderPlanEntry>>
}

export interface BuildArtifacts {
  readonly checksum: string
  readonly graph: ApplicationGraph
  readonly routes: readonly RouteNode[]
  readonly providers: {
    readonly order: readonly string[]
    readonly providers: Readonly<Record<string, ProviderPlanEntry>>
  }
  readonly schemas: Readonly<
    Record<string, { usedBy: readonly string[]; positions: readonly string[] }>
  >
  readonly manifest: AotManifest
}

interface ParsedModule {
  readonly name: string
  readonly global: boolean
  readonly internal: boolean
  readonly imports: readonly string[]
  readonly providers: readonly string[]
  readonly controllers: readonly string[]
  readonly exports: readonly string[]
  readonly location: SourceLocation
}

interface ParsedProvider {
  readonly name: string
  readonly kind: ProviderNode["kind"]
  readonly scope: ProviderNode["scope"]
  readonly role: ProviderNode["role"]
  readonly deps: readonly string[]
  readonly routes: readonly {
    readonly method: string
    readonly path: string
    readonly handler: string
    readonly contracts: RouteNode["contracts"]
    readonly location: SourceLocation
  }[]
  readonly consumedEvents: readonly string[]
  readonly location: SourceLocation
}

interface ParsedEvent {
  readonly name: string
  readonly location: SourceLocation
}

interface ParsedWorkflow {
  readonly name: string
  readonly steps: readonly string[]
  readonly trigger: string | null
  readonly location: SourceLocation
}

interface ParsedQueue {
  readonly name: string
  readonly location: SourceLocation
}

/**
 * Statically inspects TypeScript source files without executing user code, env checks, or
 * database connections. Because CANON §4 makes every DI edge explicit via `@Injectable({ deps })`,
 * `static deps = [...]`, or `defineService({ inject })`, the entire graph can be extracted
 * straight from the AST.
 */
export function analyzeProject(options: StaticAnalysisOptions): StaticAnalysisResult {
  const sourceRoot = options.sourceDir
    ? options.sourceDir.startsWith("/")
      ? options.sourceDir
      : join(options.root, options.sourceDir)
    : join(options.root, "src")

  const files = options.files ? [...options.files] : collectSourceFiles(sourceRoot)
  const modulesBySymbol = new Map<string, ParsedModule>()
  const providersBySymbol = new Map<string, ParsedProvider>()
  const eventsBySymbol = new Map<string, ParsedEvent>()
  const workflows: ParsedWorkflow[] = []
  const queues: ParsedQueue[] = []
  const diagnostics: StaticDiagnostic[] = []
  const sourceMap: Record<string, SourceLocation> = {}

  for (const file of files) {
    const text = readFileSync(file, "utf8")
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const rel = relative(options.root, file).replace(/\\/g, "/")

    const visit = (node: ts.Node): void => {
      if (ts.isClassDeclaration(node) && node.name !== undefined) {
        inspectClass(node, sf, rel, modulesBySymbol, providersBySymbol, eventsBySymbol, diagnostics)
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
            inspectVariable(
              decl.name.text,
              decl.initializer,
              sf,
              rel,
              modulesBySymbol,
              providersBySymbol,
              eventsBySymbol,
              workflows,
              queues,
            )
          }
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  const moduleNodes: ModuleNode[] = []
  const providerNodes: ProviderNode[] = []
  const routeNodes: RouteNode[] = []
  const eventNodesMap = new Map<
    string,
    { id: string; name: string; producers: string[]; consumers: string[] }
  >()
  const edges: DependencyEdge[] = []
  const providerToModule = new Map<string, string>()

  for (const [symbol, mod] of modulesBySymbol) {
    const mId = moduleId(mod.name)
    sourceMap[mId] = mod.location
    for (const sym of [...mod.providers, ...mod.controllers]) {
      providerToModule.set(sym, mod.name)
    }
    if (!modulesBySymbol.has(symbol)) continue
  }

  for (const mod of modulesBySymbol.values()) {
    const mId = moduleId(mod.name)
    const importIds = mod.imports
      .map((sym) => modulesBySymbol.get(sym)?.name ?? toModuleSlug(sym))
      .map((name) => moduleId(name))
    const exportSet = new Set(mod.exports)

    const modProviderIds: string[] = []
    const modControllerIds: string[] = []
    const modExportIds: string[] = []

    for (const sym of [...mod.providers, ...mod.controllers]) {
      const parsed = providersBySymbol.get(sym)
      const pId = providerId(mod.name, parsed?.name ?? sym)
      const isController = mod.controllers.includes(sym) || parsed?.role === "controller"
      if (isController) modControllerIds.push(pId)
      else modProviderIds.push(pId)
      if (exportSet.has(sym)) modExportIds.push(pId)

      const depIds = (parsed?.deps ?? []).flatMap((depSym) => {
        const ownerModule = providerToModule.get(depSym)
        if (ownerModule === undefined) return []
        return [providerId(ownerModule, providersBySymbol.get(depSym)?.name ?? depSym)]
      })

      providerNodes.push({
        id: pId,
        name: parsed?.name ?? sym,
        module: mId,
        kind: parsed?.kind ?? "class",
        scope: parsed?.scope ?? "singleton",
        visibility: exportSet.has(sym) ? "public" : "internal",
        role: isController ? "controller" : "provider",
        implementation: parsed?.name ?? sym,
        dependencies: depIds,
        internal: mod.internal,
        variants: undefined,
        variantOf: undefined,
      })

      if (parsed !== undefined) {
        sourceMap[pId] = parsed.location
      }

      for (const depId of depIds) {
        edges.push({
          id: `${pId}->${depId}`,
          from: pId,
          to: depId,
          kind: "provides",
        })
      }

      for (const route of parsed?.routes ?? []) {
        const rId = routeId(route.method, route.path)
        sourceMap[rId] = route.location
        routeNodes.push({
          id: rId,
          method: route.method,
          path: route.path,
          module: mId,
          controller: pId,
          handler: route.handler,
          contracts: route.contracts,
        })
        edges.push({
          id: `${pId}->${rId}`,
          from: pId,
          to: rId,
          kind: "handles",
        })
      }

      for (const evSym of new Set(parsed?.consumedEvents ?? [])) {
        const evName = eventsBySymbol.get(evSym)?.name ?? evSym
        const eId = eventId(evName)
        const existing = eventNodesMap.get(eId) ?? {
          id: eId,
          name: evName,
          producers: [],
          consumers: [],
        }
        if (!existing.consumers.includes(pId)) {
          existing.consumers.push(pId)
        }
        eventNodesMap.set(eId, existing)
        const edgeId = `${pId}->${eId}`
        if (!edges.some((edge) => edge.id === edgeId)) {
          edges.push({
            id: edgeId,
            from: pId,
            to: eId,
            kind: "consumes",
          })
        }
      }
    }

    for (const targetModuleId of importIds) {
      edges.push({
        id: `${mId}->${targetModuleId}`,
        from: mId,
        to: targetModuleId,
        kind: "imports",
      })
    }

    moduleNodes.push({
      id: mId,
      name: mod.name,
      global: mod.global,
      internal: mod.internal,
      imports: importIds,
      providers: modProviderIds,
      controllers: modControllerIds,
      exports: modExportIds,
    })
  }

  for (const ev of eventsBySymbol.values()) {
    const eId = eventId(ev.name)
    sourceMap[eId] = ev.location
    if (!eventNodesMap.has(eId)) {
      eventNodesMap.set(eId, { id: eId, name: ev.name, producers: [], consumers: [] })
    }
  }

  const eventNodes: EventNode[] = [...eventNodesMap.values()].map((ev) => ({
    id: ev.id,
    name: ev.name,
    module: "module:events",
    producers: ev.producers,
    consumers: ev.consumers,
  }))

  const workflowNodes: WorkflowNode[] = workflows.map((wf) => {
    const id = workflowId(wf.name)
    sourceMap[id] = wf.location
    if (wf.trigger !== null) {
      edges.push({
        id: `${eventId(wf.trigger)}->${id}`,
        from: eventId(wf.trigger),
        to: id,
        kind: "triggers",
      })
    }
    return {
      id,
      name: wf.name,
      module: "module:workflows",
      steps: wf.steps,
      trigger: wf.trigger,
    }
  })

  const queueNodes: QueueNode[] = queues.map((q) => {
    const id = queueId(q.name)
    sourceMap[id] = q.location
    return {
      id,
      name: q.name,
      module: "module:queues",
      workers: 0,
    }
  })

  const rootName =
    options.rootModule ?? modulesBySymbol.get("AppModule")?.name ?? moduleNodes[0]?.name ?? "app"
  const root = rootName.startsWith("module:") ? rootName : moduleId(rootName)

  const graph = normalizeGraph({
    version: GRAPH_VERSION,
    root,
    modules: moduleNodes,
    providers: providerNodes,
    routes: routeNodes,
    events: eventNodes,
    workflows: workflowNodes,
    queues: queueNodes,
    dependencies: edges,
  })

  return { graph, sourceMap, diagnostics }
}

/**
 * Compares a statically-analyzed graph with a runtime-booted graph so dynamically
 * registered nodes (plugins, conditional providers, framework modules) are distinguished
 * from static source declarations.
 */
export function reconcileGraphs(
  staticGraph: ApplicationGraph,
  runtimeGraph: ApplicationGraph,
): GraphReconciliation {
  const collections = ["modules", "providers", "routes", "events", "workflows", "queues"] as const

  const entries: ReconciledEntry[] = []
  const onlyStatic: string[] = []
  const onlyRuntime: string[] = []
  const matched: string[] = []

  for (const collection of collections) {
    const sIds = new Set((staticGraph[collection] ?? []).map((n) => n.id))
    const rIds = new Set((runtimeGraph[collection] ?? []).map((n) => n.id))
    const all = new Set([...sIds, ...rIds])

    for (const id of [...all].sort()) {
      const inStatic = sIds.has(id)
      const inRuntime = rIds.has(id)
      const origin: NodeOrigin = inStatic && inRuntime ? "both" : inStatic ? "static" : "runtime"
      entries.push({ id, collection, origin })
      if (origin === "both") matched.push(id)
      else if (origin === "static") onlyStatic.push(id)
      else onlyRuntime.push(id)
    }
  }

  return { entries, onlyStatic, onlyRuntime, matched }
}

/** Computes a deterministic SHA-256 checksum over the canonicalized graph JSON. */
export function computeGraphChecksum(graph: ApplicationGraph): string {
  const canonical = serializeGraph(graph, 0)
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`
}

/**
 * Builds the Phase 4 deterministic artifact bundle (`graph.json`, `routes.json`,
 * `providers.json` with topological resolution order, `schemas.json`, and `aotManifest`).
 */
export function buildArtifacts(graph: ApplicationGraph): BuildArtifacts {
  const normalized = normalizeGraph(graph)
  const checksum = computeGraphChecksum(normalized)
  const order = topologicalProviderOrder(normalized.providers)
  const providers: Record<string, ProviderPlanEntry> = {}

  for (const node of normalized.providers) {
    providers[node.id] = {
      id: node.id,
      name: node.name,
      module: node.module,
      scope: node.scope,
      kind: node.kind,
      dependencies: node.dependencies,
      exported: node.visibility === "public",
    }
  }

  const schemas: Record<string, { usedBy: string[]; positions: string[] }> = {}
  for (const route of normalized.routes) {
    for (const [position, name] of Object.entries(route.contracts)) {
      if (name === undefined) continue
      const entry = schemas[name] ?? { usedBy: [], positions: [] }
      if (!entry.usedBy.includes(route.id)) entry.usedBy.push(route.id)
      if (!entry.positions.includes(position)) entry.positions.push(position)
      schemas[name] = entry
    }
  }

  for (const entry of Object.values(schemas)) {
    entry.usedBy.sort()
    entry.positions.sort()
  }

  const manifest: AotManifest = {
    schemaVersion: 1,
    checksum,
    root: normalized.root,
    order,
    providers,
  }

  return {
    checksum,
    graph: normalized,
    routes: normalized.routes,
    providers: { order, providers },
    schemas,
    manifest,
  }
}

function topologicalProviderOrder(providers: readonly ProviderNode[]): string[] {
  const byId = new Map(providers.map((node) => [node.id, node]))
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const order: string[] = []

  const visit = (node: ProviderNode): void => {
    if (visited.has(node.id) || visiting.has(node.id)) return
    visiting.add(node.id)
    for (const depId of node.dependencies) {
      const dep = byId.get(depId)
      if (dep !== undefined) visit(dep)
    }
    visiting.delete(node.id)
    visited.add(node.id)
    order.push(node.id)
  }

  for (const provider of providers) visit(provider)
  return order
}

function collectSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const files: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") {
        continue
      }
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (
        /\.(ts|tsx|mts|cts)$/.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        files.push(full)
      }
    }
  }
  walk(dir)
  return files.sort()
}

function locationOf(node: ts.Node, sf: ts.SourceFile, file: string): SourceLocation {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
  return { file, line: line + 1, column: character + 1 }
}

function inspectClass(
  node: ts.ClassDeclaration,
  sf: ts.SourceFile,
  file: string,
  modules: Map<string, ParsedModule>,
  providers: Map<string, ParsedProvider>,
  _events: Map<string, ParsedEvent>,
  diagnostics: StaticDiagnostic[],
): void {
  const name = node.name?.text
  if (name === undefined) return
  const loc = locationOf(node, sf, file)

  const decorators = ts.getDecorators(node) ?? []
  const moduleDec = findDecorator(decorators, "Module")
  if (moduleDec !== undefined) {
    const obj = firstObjectArg(moduleDec)
    modules.set(name, {
      name: stringProp(obj, "name") ?? toModuleSlug(name),
      global: boolProp(obj, "global") ?? false,
      internal: boolProp(obj, "internal") ?? false,
      imports: identifierArrayProp(obj, "imports"),
      providers: identifierArrayProp(obj, "providers"),
      controllers: identifierArrayProp(obj, "controllers"),
      exports: identifierArrayProp(obj, "exports"),
      location: loc,
    })
    return
  }

  const injectableDec = findDecorator(decorators, "Injectable")
  const controllerDec = findDecorator(decorators, "Controller")
  if (injectableDec === undefined && controllerDec === undefined) return

  const staticDeps = readStaticDeps(node)
  const decOpts = firstObjectArg(injectableDec ?? controllerDec)
  const decoratorDeps = identifierArrayProp(decOpts, "deps")

  if (staticDeps !== undefined && decoratorDeps.length > 0) {
    diagnostics.push({
      code: "LTC004",
      severity: "error",
      message: `${name} declares both \`static deps\` and decorator \`deps\`.`,
      fix: "Keep dependency declarations in one place: either `static deps = [...]` or `@Injectable({ deps: [...] })`.",
      location: loc,
    })
  }

  const deps = staticDeps ?? decoratorDeps
  const ctor = node.members.find((m): m is ts.ConstructorDeclaration =>
    ts.isConstructorDeclaration(m),
  )
  if (ctor !== undefined && deps.length !== ctor.parameters.length) {
    diagnostics.push({
      code: "LTC004",
      severity: "warning",
      message: `${name} declares ${deps.length} deps but constructor accepts ${ctor.parameters.length} parameter(s).`,
      fix: `Match \`deps\` length (${deps.length}) to constructor parameters (${ctor.parameters.length}).`,
      location: loc,
    })
  }

  const scope = parseScope(decOpts)
  const prefix =
    controllerDec === undefined ? "" : normalizeRoutePath(firstStringArg(controllerDec) ?? "/")
  const routes: ParsedProvider["routes"][number][] = []
  const consumedEvents: string[] = []

  for (const member of node.members) {
    if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue
    const methodDecorators = ts.getDecorators(member) ?? []
    const methodName = member.name.text

    for (const dec of methodDecorators) {
      const decName = decoratorName(dec)
      if (decName === undefined) continue
      const upper = decName.toUpperCase()
      if (
        upper === "GET" ||
        upper === "POST" ||
        upper === "PUT" ||
        upper === "PATCH" ||
        upper === "DELETE" ||
        upper === "HEAD" ||
        upper === "OPTIONS"
      ) {
        const sub = firstStringArg(dec) ?? ""
        const contractDec = findDecorator(methodDecorators, "Contract")
        const contractObj = firstObjectArg(contractDec)
        routes.push({
          method: upper,
          path: joinRoutePath(prefix, sub),
          handler: methodName,
          contracts: extractContracts(contractObj),
          location: locationOf(member, sf, file),
        })
      } else if (decName === "OnEvent") {
        const evArg = firstArgIdentifierOrString(dec)
        if (evArg !== undefined) consumedEvents.push(evArg)
      }
    }
  }

  providers.set(name, {
    name,
    kind: "class",
    scope,
    role: controllerDec !== undefined ? "controller" : "provider",
    deps,
    routes,
    consumedEvents,
    location: loc,
  })
}

function inspectVariable(
  symbol: string,
  init: ts.Expression,
  sf: ts.SourceFile,
  file: string,
  modules: Map<string, ParsedModule>,
  providers: Map<string, ParsedProvider>,
  events: Map<string, ParsedEvent>,
  workflows: ParsedWorkflow[],
  queues: ParsedQueue[],
): void {
  if (!ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) return
  const callee = init.expression.text
  const loc = locationOf(init, sf, file)

  if (callee === "defineModule") {
    const obj = firstArgObject(init)
    modules.set(symbol, {
      name: stringProp(obj, "name") ?? toModuleSlug(symbol),
      global: boolProp(obj, "global") ?? false,
      internal: boolProp(obj, "internal") ?? false,
      imports: identifierArrayProp(obj, "imports"),
      providers: identifierArrayProp(obj, "providers"),
      controllers: identifierArrayProp(obj, "controllers"),
      exports: identifierArrayProp(obj, "exports"),
      location: loc,
    })
  } else if (callee === "defineService") {
    const obj = firstArgObject(init)
    providers.set(symbol, {
      name: stringProp(obj, "name") ?? symbol,
      kind: "factory",
      scope: parseScope(obj),
      role: "provider",
      deps: identifierArrayProp(obj, "inject"),
      routes: [],
      consumedEvents: [],
      location: loc,
    })
  } else if (callee === "event") {
    const name = firstArgString(init)
    if (name !== undefined) events.set(symbol, { name, location: loc })
  } else if (callee === "defineWorkflow") {
    const obj = firstArgObject(init)
    const name = stringProp(obj, "name") ?? symbol
    const trigger = identifierOrStringProp(obj, "trigger")
    const steps = arrayPropNames(obj, "steps")
    workflows.push({
      name,
      steps,
      trigger: trigger === undefined ? null : (events.get(trigger)?.name ?? trigger),
      location: loc,
    })
  } else if (callee === "defineQueue") {
    const name = firstArgString(init) ?? symbol
    queues.push({ name, location: loc })
  }
}

function findDecorator(
  decorators: readonly ts.Decorator[],
  name: string,
): ts.Decorator | undefined {
  return decorators.find((dec) => decoratorName(dec) === name)
}

function decoratorName(dec: ts.Decorator): string | undefined {
  const expr = dec.expression
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) return expr.expression.text
  return undefined
}

function firstObjectArg(dec: ts.Decorator | undefined): ts.ObjectLiteralExpression | undefined {
  if (dec === undefined || !ts.isCallExpression(dec.expression)) return undefined
  return firstArgObject(dec.expression)
}

function firstArgObject(call: ts.CallExpression): ts.ObjectLiteralExpression | undefined {
  const arg = call.arguments[0]
  return arg !== undefined && ts.isObjectLiteralExpression(arg) ? arg : undefined
}

function firstStringArg(dec: ts.Decorator): string | undefined {
  if (!ts.isCallExpression(dec.expression)) return undefined
  return firstArgString(dec.expression)
}

function firstArgString(call: ts.CallExpression): string | undefined {
  const arg = call.arguments[0]
  return arg !== undefined && ts.isStringLiteralLike(arg) ? arg.text : undefined
}

function firstArgIdentifierOrString(dec: ts.Decorator): string | undefined {
  if (!ts.isCallExpression(dec.expression)) return undefined
  const arg = dec.expression.arguments[0]
  if (arg === undefined) return undefined
  if (ts.isStringLiteralLike(arg)) return arg.text
  if (ts.isIdentifier(arg)) return arg.text
  return undefined
}

function propValue(
  obj: ts.ObjectLiteralExpression | undefined,
  key: string,
): ts.Expression | undefined {
  if (obj === undefined) return undefined
  for (const prop of obj.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === key) ||
        (ts.isStringLiteralLike(prop.name) && prop.name.text === key))
    ) {
      return prop.initializer
    }
  }
  return undefined
}

function stringProp(obj: ts.ObjectLiteralExpression | undefined, key: string): string | undefined {
  const value = propValue(obj, key)
  return value !== undefined && ts.isStringLiteralLike(value) ? value.text : undefined
}

function boolProp(obj: ts.ObjectLiteralExpression | undefined, key: string): boolean | undefined {
  const value = propValue(obj, key)
  if (value === undefined) return undefined
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false
  return undefined
}

function identifierOrStringProp(
  obj: ts.ObjectLiteralExpression | undefined,
  key: string,
): string | undefined {
  const value = propValue(obj, key)
  if (value === undefined) return undefined
  if (ts.isIdentifier(value)) return value.text
  if (ts.isStringLiteralLike(value)) return value.text
  return undefined
}

function identifierArrayProp(obj: ts.ObjectLiteralExpression | undefined, key: string): string[] {
  const value = propValue(obj, key)
  if (value === undefined || !ts.isArrayLiteralExpression(value)) return []
  return value.elements.flatMap((el) => {
    if (ts.isIdentifier(el)) return [el.text]
    if (ts.isStringLiteralLike(el)) return [el.text]
    return []
  })
}

function arrayPropNames(obj: ts.ObjectLiteralExpression | undefined, key: string): string[] {
  const value = propValue(obj, key)
  if (value === undefined || !ts.isArrayLiteralExpression(value)) return []
  return value.elements.flatMap((el) => {
    if (ts.isObjectLiteralExpression(el)) {
      const name = stringProp(el, "name")
      return name === undefined ? [] : [name]
    }
    if (ts.isIdentifier(el)) return [el.text]
    return []
  })
}

function readStaticDeps(node: ts.ClassDeclaration): string[] | undefined {
  for (const member of node.members) {
    if (!ts.isPropertyDeclaration(member)) continue
    const isStatic = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) ?? false
    if (!isStatic || !ts.isIdentifier(member.name) || member.name.text !== "deps") continue
    if (member.initializer !== undefined && ts.isArrayLiteralExpression(member.initializer)) {
      return member.initializer.elements.flatMap((el) =>
        ts.isIdentifier(el) ? [el.text] : ts.isStringLiteralLike(el) ? [el.text] : [],
      )
    }
  }
  return undefined
}

function parseScope(obj: ts.ObjectLiteralExpression | undefined): ProviderNode["scope"] {
  const value = propValue(obj, "scope")
  if (value === undefined) return "singleton"
  const text = ts.isPropertyAccessExpression(value)
    ? value.name.text.toLowerCase()
    : ts.isStringLiteralLike(value)
      ? value.text.toLowerCase()
      : "singleton"
  if (
    text === "singleton" ||
    text === "module" ||
    text === "request" ||
    text === "tenant" ||
    text === "transient"
  ) {
    return text
  }
  return "singleton"
}

function extractContracts(obj: ts.ObjectLiteralExpression | undefined): RouteNode["contracts"] {
  if (obj === undefined) return {}
  const params = identifierOrStringProp(obj, "params")
  const query = identifierOrStringProp(obj, "query")
  const body = identifierOrStringProp(obj, "body")
  const response = identifierOrStringProp(obj, "response")
  return {
    ...(params === undefined ? {} : { params }),
    ...(query === undefined ? {} : { query }),
    ...(body === undefined ? {} : { body }),
    ...(response === undefined ? {} : { response }),
  }
}

function toModuleSlug(name: string): string {
  return name
    .replace(/Module$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
}

function normalizeRoutePath(path: string): string {
  const cleaned = `/${path}`.replace(/\/+/g, "/")
  return cleaned.length > 1 ? cleaned.replace(/\/$/, "") : cleaned
}

function joinRoutePath(prefix: string, sub: string): string {
  if (sub === "" || sub === "/") return normalizeRoutePath(prefix)
  return normalizeRoutePath(`${prefix}/${sub}`)
}
