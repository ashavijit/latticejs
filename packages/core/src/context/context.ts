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
  /** Whether `state` has been touched — readers can check this to skip its lazy allocation. */
  readonly hasState: boolean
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
  /**
   * The abort signal, or a thunk that builds it on first use.
   *
   * Transports pass a thunk: constructing an `AbortController` and linking it to the
   * client's disconnect signal is pure waste for the many handlers that never read
   * `ctx.signal`.
   */
  signal?: AbortSignal | (() => AbortSignal)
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
  readonly container: Container
  readonly startedAt: number
  user?: unknown
  tenant?: Tenant | undefined
  #traceId: string | undefined
  #spanId: string | undefined
  #parentLogger: Logger
  #logger: Logger | undefined = undefined
  #state: Map<string | symbol, unknown> | undefined = undefined
  #scopeSource: ScopeState | (() => ScopeState)
  #scope: ScopeState | undefined = undefined
  #signalSource: AbortSignal | (() => AbortSignal) | undefined
  #signal: AbortSignal | undefined = undefined

  constructor(options: CreateContextOptions, requestId: string) {
    this.requestId = requestId
    this.container = options.container
    this.#traceId = options.correlation?.traceId
    this.#spanId = options.correlation?.spanId
    this.#scopeSource = options.scope
    this.#signalSource = options.signal
    this.startedAt = Date.now()
    this.tenant = options.tenant
    this.#parentLogger = options.logger
  }

  get traceId(): string {
    this.#traceId ??= randomHex(16)
    return this.#traceId
  }

  get spanId(): string {
    this.#spanId ??= randomHex(8)
    return this.#spanId
  }

  get signal(): AbortSignal {
    if (this.#signal === undefined) {
      const source = this.#signalSource
      this.#signal =
        source === undefined ? neverAborted() : typeof source === "function" ? source() : source
    }
    return this.#signal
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

  /**
   * Whether anything has touched `state` yet.
   *
   * `state` is built lazily on first access, so a hot path that only wants to *read* a
   * possible entry can check this first and skip both the map allocation and the lookup.
   */
  get hasState(): boolean {
    return this.#state !== undefined
  }
}

/**
 * Builds a context, generating any correlation ids the caller did not supply.
 *
 * Only the request id is generated eagerly (transports echo it on a response header);
 * trace and span ids are minted on first read, typically by the logger.
 */
export function createContext(options: CreateContextOptions): Context {
  return new LatticeContext(options, options.correlation?.requestId ?? `req_${randomHex(8)}`)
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
