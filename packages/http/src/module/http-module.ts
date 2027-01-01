import {
  type Constructor,
  defineModule,
  definePlugin,
  LatticeError,
  LatticeErrorCode,
  LOGGER,
  type Logger,
  type ModuleDefinition,
  type Plugin,
  TENANCY_OPTIONS,
  TENANT_REGISTRY,
  TENANT_RESOLVER,
  TenantScopeManager,
  type Token,
  token,
} from "latticejs-core"
import type { AdapterOptions, HttpAdapter } from "../adapter/adapter.js"
import { NodeHttpAdapter } from "../adapter/node-adapter.js"
import type { HttpContext } from "../context/http-context.js"
import { contractNames, validate } from "../contract/route-contract.js"
import { joinPath } from "../decorators/controller.js"
import { readController } from "../decorators/metadata.js"
import { RouteBuilder, type RouteSpec } from "../functional/route-builder.js"
import { type BodyParserOptions, bodyParser } from "../middleware/body-parser.js"
import { type CompressionOptions, compression } from "../middleware/compression.js"
import { type CookieParserOptions, cookies } from "../middleware/cookies.js"
import { type CorsOptions, cors } from "../middleware/cors.js"
import { type EtagOptions, etag } from "../middleware/etag.js"
import { type RateLimitOptions, rateLimit } from "../middleware/rate-limit.js"
import type { RequestIdOptions } from "../middleware/request-id.js"
import { type RequestLoggerOptions, requestLogger } from "../middleware/request-logger.js"
import { type SecurityHeadersOptions, securityHeaders } from "../middleware/security-headers.js"
import { type TimeoutOptions, timeout } from "../middleware/timeout.js"
import {
  buildOpenApiDocument,
  type OpenApiDocument,
  type OpenApiInfo,
  storeOpenApiDocument,
} from "../openapi/document.js"
import type { Handler, NamedStage } from "../pipeline/stage.js"
import { normalizePath } from "../router/path.js"
import { Router } from "../router/router.js"
import { HttpTransport, type TenancyBinding } from "../transport/http-transport.js"
import type { SocketDefinition } from "../websocket/gateway.js"
import { SocketServer } from "../websocket/gateway.js"
import { type HealthOptions, type HealthState, healthHandlers } from "./health.js"

/** A stage group that is either configured, or explicitly switched off. */
type Toggle<T> = T | false

export interface HttpModuleOptions {
  port?: number
  host?: string
  /** Server implementation. Defaults to Node's `http`. */
  adapter?: HttpAdapter
  /** Options for the built-in adapter. Ignored when `adapter` is supplied. */
  adapterOptions?: AdapterOptions
  /** Routes declared functionally, alongside any controllers. */
  routes?: readonly (RouteBuilder | RouteSpec)[]
  /** WebSocket endpoints served off the same port via HTTP upgrade. */
  sockets?: readonly SocketDefinition[]
  /** Stages appended after the built-in ones, applying to every route. */
  use?: readonly NamedStage[]

  requestId?: Toggle<RequestIdOptions>
  requestLogger?: Toggle<RequestLoggerOptions>
  security?: Toggle<SecurityHeadersOptions>
  cors?: Toggle<CorsOptions>
  rateLimit?: Toggle<RateLimitOptions>
  timeout?: Toggle<TimeoutOptions>
  compression?: Toggle<CompressionOptions>
  etag?: Toggle<EtagOptions>
  cookies?: Toggle<CookieParserOptions>
  bodyParser?: Toggle<BodyParserOptions>

  /** How long in-flight requests get to finish during shutdown. */
  shutdownGraceMs?: number
  /**
   * Whether to resolve a tenant per request.
   *
   * Defaults to on when `TenancyModule` is present, off when it is not.
   */
  tenancy?: boolean
  /**
   * Health probes. On by default: `/health`, `/health/live`, `/health/ready`, aggregating
   * every provider's `onHealthCheck`. Readiness reports 503 once shutdown begins, so a load
   * balancer drains the instance before connections start failing.
   */
  health?: Toggle<HealthOptions>
  /** Serve the generated OpenAPI 3.1 document. Off unless configured. */
  openapi?: { path?: string; info?: OpenApiInfo }
}

const MODULE_ID = "module:http"

/**
 * Serves an application over HTTP.
 *
 * Import it once in the root module. It discovers every `@Controller` in the graph, compiles
 * the routing table, contributes the route nodes that `lattice routes` and the OpenAPI
 * generator read, and registers the transport that {@link Application.listen} starts.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [
 *     HttpModule.forRoot({
 *       port: 3000,
 *       cors: { origin: ["https://app.example.com"], credentials: true },
 *       security: {},
 *       compression: {},
 *       rateLimit: { limit: 300, windowMs: 60_000 },
 *     }),
 *     UserModule,
 *   ],
 * })
 * class AppModule {}
 * ```
 */
export const HttpModule: {
  forRoot(options?: HttpModuleOptions): ModuleDefinition
} = {
  /**
   * @throws {TypeError} Immediately, for a stage configuration that cannot be honoured — a
   * credentialed CORS wildcard, for instance. The stages are built once here purely to
   * surface those errors at the call site, then rebuilt per application: `rateLimit()` owns a
   * counter store, and sharing one between two applications would let them consume each
   * other's quota.
   */
  forRoot(options: HttpModuleOptions = {}): ModuleDefinition {
    validateStageOptions(options)

    return defineModule({
      name: "http",
      internal: true,
      global: true,
      providers: [
        {
          provide: SOCKETS,
          inject: [LOGGER],
          useFactory: (logger: Logger) =>
            new SocketServer(options.sockets ?? [], logger.child({ component: "ws" })),
        },
      ],
      exports: [SOCKETS],
      plugins: [() => createHttpPlugin(options)],
    })
  },
}

/** The socket server — resolve it to reach a path's hub for server-initiated pushes. */
export const SOCKETS: Token<SocketServer> = token<SocketServer>("SocketServer")

function createHttpPlugin(options: HttpModuleOptions): Plugin {
  const router = new Router()
  const instances = new Map<string, object>()
  const healthState: HealthState = { container: undefined, shuttingDown: false }
  const documentBox: { document: OpenApiDocument | undefined; serialized: string | undefined } = {
    document: undefined,
    serialized: undefined,
  }

  router.use(...buildStages(options))

  return definePlugin({
    name: "http",

    setup({ graph, bindings, addRoutes, addEdges }) {
      if (options.health !== false) {
        const base = normalizePath(options.health?.path ?? "/health")
        const timeoutMs = options.health?.timeoutMs ?? 3_000
        const probes = healthHandlers(healthState, timeoutMs)

        router.add({
          method: "GET",
          path: base,
          handler: probes.full,
          module: MODULE_ID,
          handlerName: "health",
          internal: true,
        })
        router.add({
          method: "GET",
          path: `${base}/live`,
          handler: () => probes.live(),
          module: MODULE_ID,
          handlerName: "health.live",
          internal: true,
        })
        router.add({
          method: "GET",
          path: `${base}/ready`,
          handler: probes.ready,
          module: MODULE_ID,
          handlerName: "health.ready",
          internal: true,
        })
      }

      if (options.openapi !== undefined) {
        router.add({
          method: "GET",
          path: normalizePath(options.openapi.path ?? "/openapi.json"),
          handler: (context) => {
            context.response.type("application/json")
            return documentBox.serialized
          },
          module: MODULE_ID,
          handlerName: "openapi",
          internal: true,
        })
      }
      for (const node of graph.providers) {
        if (node.role !== "controller") continue

        const target = bindings.instances.get(node.id)?.target
        const metadata = target === undefined ? undefined : readController(target)

        if (metadata === undefined) {
          throw new LatticeError(
            LatticeErrorCode.MISSING_METADATA,
            `${node.name} is listed in \`controllers\` but is not decorated with @Controller.`,
            {
              location: node.id,
              fix: `Add \`@Controller("/path")\` to ${node.name}, or move it to \`providers\` if it is not a request handler.`,
            },
          )
        }

        for (const route of metadata.routes) {
          router.add({
            method: route.method,
            path: joinPath(metadata.prefix, route.path),
            handler: controllerHandler(instances, node.id, route.handlerName, route.statusCode),
            stages: [
              ...metadata.stages,
              ...(route.contract === undefined ? [] : [validate(route.contract)]),
              ...route.stages,
            ],
            module: node.module,
            controller: node.id,
            handlerName: route.handlerName,
            contracts: route.contract === undefined ? {} : contractNames(route.contract),
            contract: route.contract,
            statusCode: route.statusCode,
          })
        }
      }

      for (const entry of options.routes ?? []) {
        for (const spec of entry instanceof RouteBuilder ? entry.specs() : [entry]) {
          router.add({
            method: spec.method,
            path: spec.path,
            handler: functionalHandler(spec),
            stages: spec.stages,
            module: MODULE_ID,
            controller: undefined,
            handlerName: spec.name,
            contracts: spec.contracts,
            contract: spec.contract,
            statusCode: spec.statusCode,
          })
        }
      }

      const compiled = router.compile()
      documentBox.document = buildOpenApiDocument(compiled, options.openapi?.info)
      documentBox.serialized = JSON.stringify(documentBox.document)

      addRoutes(compiled.map((route) => route.node))

      addRoutes(
        (options.sockets ?? []).map((socket) => ({
          id: `route:WS ${socket.path}`,
          method: "WS",
          path: socket.path,
          module: MODULE_ID,
          controller: undefined,
          handler: "socket",
          contracts: {},
        })),
      )
      addEdges(
        compiled
          .filter((route) => route.node.controller !== undefined)
          .map((route) => ({
            id: `${route.node.controller as string}->${route.node.id}`,
            from: route.node.controller as string,
            to: route.node.id,
            kind: "handles" as const,
          })),
      )
    },

    finalize(graph) {
      if (documentBox.document !== undefined) storeOpenApiDocument(graph, documentBox.document)
      if ((options.sockets ?? []).length > 0) {
        const key = Symbol.for("latticejs.asyncapi.contributions")
        const scope = globalThis as { [key]?: WeakMap<object, unknown[]> }
        scope[key] ??= new WeakMap()
        const existing = scope[key].get(graph) ?? []
        scope[key].set(graph, [
          ...existing,
          ...(options.sockets ?? []).map((socket) => ({
            kind: "websocket",
            name: socket.path,
            address: socket.path,
          })),
        ])
      }
    },

    async start({ container, graph, logger, addTransport, addLifecycleListener }) {
      for (const node of graph.providers) {
        if (node.role !== "controller") continue
        if (node.scope !== "singleton" && node.scope !== "module") continue
        instances.set(node.id, (await container.resolveById(node.id)) as object)
      }

      const requestIdOptions = options.requestId
      const adapter = options.adapter ?? new NodeHttpAdapter(options.adapterOptions ?? {})
      const transport = new HttpTransport({
        exposeAbortController: options.timeout !== undefined && options.timeout !== false,
        echoRequestId:
          requestIdOptions === false || requestIdOptions?.echo === false
            ? false
            : (requestIdOptions?.header ?? "x-request-id"),
        ...(requestIdOptions === undefined ? {} : { requestId: requestIdOptions }),
        port: options.port ?? 3000,
        host: options.host ?? "0.0.0.0",
        adapter,
        router,
        container,
        logger,
        graph,
        tenancy: await resolveTenancy(container, options),
        ...(options.shutdownGraceMs === undefined
          ? {}
          : { shutdownGraceMs: options.shutdownGraceMs }),
      })

      healthState.container = container

      if ((options.sockets ?? []).length > 0) {
        if (adapter.onUpgrade === undefined) {
          throw new LatticeError(
            LatticeErrorCode.CONFIG_INVALID,
            `The "${adapter.name}" adapter cannot host WebSockets: it has no onUpgrade hook.`,
            {
              fix: "Use the built-in Node adapter for socket endpoints, or add onUpgrade to the custom adapter.",
            },
          )
        }
        const sockets = await container.resolve(SOCKETS)
        adapter.onUpgrade(sockets.handleUpgrade)
        addLifecycleListener("http.sockets", sockets)
      }

      addTransport(transport)
      addLifecycleListener("http", transport)
      addLifecycleListener("http.health", {
        beforeApplicationShutdown: () => {
          healthState.shuttingDown = true
        },
      })
    },
  })
}

function validateStageOptions(options: HttpModuleOptions): void {
  // Validate fail-fast options without constructing stateful stores/timers (e.g. MemoryRateLimitStore).
  if (options.security !== undefined && options.security !== false) {
    securityHeaders(options.security)
  }
  if (options.cors !== undefined && options.cors !== false) {
    cors(options.cors)
  }
}

function buildStages(options: HttpModuleOptions): NamedStage[] {
  const stages: NamedStage[] = []
  if (options.requestLogger !== undefined && options.requestLogger !== false) {
    stages.push(requestLogger(options.requestLogger))
  }
  if (options.security !== undefined && options.security !== false) {
    stages.push(securityHeaders(options.security))
  }
  if (options.cors !== undefined && options.cors !== false) stages.push(cors(options.cors))
  if (options.rateLimit !== undefined && options.rateLimit !== false) {
    stages.push(rateLimit(options.rateLimit))
  }
  if (options.timeout !== undefined && options.timeout !== false) {
    stages.push(timeout(options.timeout))
  }
  if (options.compression !== undefined && options.compression !== false) {
    stages.push(compression(options.compression))
  }
  if (options.etag !== undefined && options.etag !== false) stages.push(etag(options.etag))
  if (options.cookies !== undefined && options.cookies !== false) {
    stages.push(cookies(options.cookies))
  }
  if (options.bodyParser !== false) stages.push(bodyParser(options.bodyParser ?? {}))

  stages.push(...(options.use ?? []))
  return stages
}

function controllerHandler(
  instances: ReadonlyMap<string, object>,
  providerId: string,
  method: string,
  statusCode: number | undefined,
): Handler {
  return function invoke(context: HttpContext): unknown {
    const cached = instances.get(providerId) as
      | Record<string, (ctx: HttpContext) => unknown>
      | undefined

    if (cached !== undefined) {
      if (statusCode !== undefined) context.response.status(statusCode)
      return cached[method]?.(context)
    }

    return resolveAndInvoke(context)
  }

  async function resolveAndInvoke(context: HttpContext): Promise<unknown> {
    const instance = (await context.container.resolveById(providerId, context.scope)) as Record<
      string,
      (ctx: HttpContext) => unknown
    >
    if (statusCode !== undefined) context.response.status(statusCode)
    return instance[method]?.(context)
  }
}

function functionalHandler(spec: RouteSpec): Handler {
  if (spec.statusCode === undefined) return spec.handler
  return function invoke(context: HttpContext): unknown {
    context.response.status(spec.statusCode as number)
    return spec.handler(context)
  }
}

async function resolveTenancy(
  container: Parameters<NonNullable<Plugin["start"]>>[0]["container"],
  options: HttpModuleOptions,
): Promise<TenancyBinding | undefined> {
  if (options.tenancy === false) return undefined

  try {
    const [resolver, registry, scopes, settings] = await Promise.all([
      container.resolve(TENANT_RESOLVER),
      container.resolve(TENANT_REGISTRY),
      container.resolve(TenantScopeManager as unknown as Constructor<TenantScopeManager>),
      container.resolve(TENANCY_OPTIONS),
    ])

    return {
      resolver,
      registry,
      scopes,
      required: settings.required,
      fallback: settings.defaultTenant,
    }
  } catch (error) {
    if (options.tenancy === true) {
      throw new LatticeError(
        LatticeErrorCode.UNRESOLVED_DEPENDENCY,
        "HttpModule was configured with `tenancy: true` but no tenancy is registered.",
        {
          fix: "Import TenancyModule.forRoot({ ... }) in your root module, or drop `tenancy: true`.",
          cause: error,
        },
      )
    }

    if (error instanceof LatticeError && error.code === LatticeErrorCode.UNRESOLVED_DEPENDENCY) {
      return undefined
    }

    throw error
  }
}
