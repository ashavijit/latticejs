import type { Container, ScopeState } from "../di/container.js"
import type { Logger } from "../observability/logger.js"
import type { Tenant } from "../tenancy/tenant.js"

/** Correlation identifiers attached to every unit of work. */
export interface Correlation {
  readonly requestId: string
  readonly traceId: string
  readonly spanId: string
}

/**
 * The ambient context threaded through requests, event handlers and workflow steps.
 *
 * Transport packages extend this with their own slots — `@latticejs/http` adds `request` and
 * `response` — but the fields below exist on every surface, which is what lets a service be
 * called from an HTTP route, a queue consumer or a workflow step without changing shape.
 */
export interface Context extends Correlation {
  readonly logger: Logger
  readonly container: Container
  /** The DI scope this unit of work resolves through. */
  readonly scope: ScopeState
  /** Aborted when the caller disconnects or the deadline elapses. */
  readonly signal: AbortSignal
  /** Milliseconds since the epoch when the unit of work started. */
  readonly startedAt: number
  /** Free-form slot for stage-to-stage communication within one unit of work. */
  readonly state: Map<string | symbol, unknown>
  user?: unknown
  tenant?: Tenant | undefined
}

export interface CreateContextOptions {
  container: Container
  /**
   * The DI scope, or a thunk that builds it on first use.
   *
   * Transports pass a thunk: a request whose handler never touches a request-scoped
   * provider then never pays for the scope's maps at all.
   */
  scope: ScopeState | (() => ScopeState)
  logger: Logger
  correlation?: Partial<Correlation>
  signal?: AbortSignal
  tenant?: Tenant
}

/**
 * One request/message/step's ambient state.
 *
 * A class so the expensive members live behind prototype getters: the child logger and the
 * state map are built on first touch, and a request that never logs and never stashes state
 * pays for neither. Field order is fixed, which keeps every instance on one V8 hidden class.
 */
class LatticeContext implements Context {
  readonly requestId: string
  readonly traceId: string
  readonly spanId: string
  readonly container: Container
  readonly signal: AbortSignal
  readonly startedAt: number
  user?: unknown
  tenant?: Tenant | undefined
  #parentLogger: Logger
  #logger: Logger | undefined = undefined
  #state: Map<string | symbol, unknown> | undefined = undefined
  #scopeSource: ScopeState | (() => ScopeState)
  #scope: ScopeState | undefined = undefined

  constructor(options: CreateContextOptions, requestId: string, traceId: string, spanId: string) {
    this.requestId = requestId
    this.traceId = traceId
    this.spanId = spanId
    this.container = options.container
    this.#scopeSource = options.scope
    this.signal = options.signal ?? neverAborted()
    this.startedAt = Date.now()
    this.tenant = options.tenant
    this.#parentLogger = options.logger
  }

  get scope(): ScopeState {
    if (this.#scope === undefined) {
      const source = this.#scopeSource
      this.#scope = typeof source === "function" ? source() : source
    }
    return this.#scope
  }

  get logger(): Logger {
    this.#logger ??= this.#parentLogger.child({
      requestId: this.requestId,
      traceId: this.traceId,
      spanId: this.spanId,
    })
    return this.#logger
  }

  get state(): Map<string | symbol, unknown> {
    this.#state ??= new Map()
    return this.#state
  }
}

/** Builds a context, generating any correlation ids the caller did not supply. */
export function createContext(options: CreateContextOptions): Context {
  return new LatticeContext(
    options,
    options.correlation?.requestId ?? `req_${randomHex(8)}`,
    options.correlation?.traceId ?? randomHex(16),
    options.correlation?.spanId ?? randomHex(8),
  )
}

let fallbackSignal: AbortSignal | undefined

function neverAborted(): AbortSignal {
  fallbackSignal ??= new AbortController().signal
  return fallbackSignal
}

const HEX_BYTE = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, "0"))

const POOL_SIZE = 4096
let pool = new Uint8Array(0)
let poolOffset = POOL_SIZE

/**
 * Hex from a pooled entropy buffer: one `getRandomValues` syscall funds ~130 requests'
 * worth of ids instead of three syscalls per request.
 */
function randomHex(bytes: number): string {
  if (poolOffset + bytes > pool.length) {
    pool = new Uint8Array(POOL_SIZE)
    crypto.getRandomValues(pool)
    poolOffset = 0
  }

  let out = ""
  const end = poolOffset + bytes
  for (let index = poolOffset; index < end; index += 1) {
    out += HEX_BYTE[pool[index] as number]
  }
  poolOffset = end
  return out
}
