import type { TransportAddress } from "@latticejs/core"
import type { HttpRequest } from "../http/request.js"
import type { HttpResponse } from "../http/response.js"

/** Handles one request. Supplied by the transport, called by the adapter. */
export type Dispatch = (request: HttpRequest, response: HttpResponse) => Promise<void>

export interface ListenOptions {
  port: number
  host: string
}

export interface AdapterOptions {
  /**
   * Whether `X-Forwarded-*` headers may be believed.
   *
   * Off by default. Turn it on only behind a proxy you control, or callers can spoof their
   * address and defeat rate limiting.
   */
  trustProxy?: boolean
  /** Number of proxies in front, counted from the right of `X-Forwarded-For`. */
  proxyDepth?: number
  /** Idle keep-alive timeout in milliseconds. */
  keepAliveTimeout?: number
  /** Maximum time to receive the full request, in milliseconds. */
  requestTimeout?: number
  /** Maximum size of request headers, in bytes. */
  maxHeaderSize?: number
}

/**
 * A server implementation the runtime can drive.
 *
 * The adapter's whole job is to turn its native request and response objects into
 * {@link HttpRequest} and {@link HttpResponse}. Nothing above this line knows whether it is
 * running on Node's `http`, Fastify, or Bun — which is what keeps the router, the pipeline
 * and every middleware portable.
 */
export interface HttpAdapter {
  readonly name: string
  /** Installs the request handler. Called once, before `listen`. */
  bind(dispatch: Dispatch): void
  /** Starts accepting connections. */
  listen(options: ListenOptions): Promise<TransportAddress>
  /**
   * Stops accepting connections and waits for in-flight requests to finish.
   *
   * @param gracePeriodMs - How long to wait before destroying idle sockets.
   */
  close(gracePeriodMs?: number): Promise<void>
  /**
   * Installs a handler for HTTP upgrade requests (WebSockets). Optional: an adapter
   * without it cannot host sockets, and HttpModule reports that at bootstrap.
   */
  onUpgrade?(handler: UpgradeHandler): void
}

/** Signature of the `upgrade` listener an adapter forwards to. */
export type UpgradeHandler = (
  request: import("node:http").IncomingMessage,
  socket: import("node:stream").Duplex,
  head: Buffer,
) => void
