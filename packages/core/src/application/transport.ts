import { type Token, token } from "../di/token.js"

/** Where a transport ended up listening. */
export interface TransportAddress {
  readonly protocol: string
  readonly host: string
  readonly port: number
  readonly url: string
}

/**
 * A way for the outside world to reach the application.
 *
 * Core knows nothing about HTTP, WebSockets or message brokers — it only knows how to start
 * and stop things that satisfy this interface, in the right order relative to lifecycle hooks.
 */
export interface Transport {
  readonly name: string
  listen(): Promise<TransportAddress>
  close(): Promise<void>
}

/**
 * Token every transport registers itself under.
 *
 * A provider bound to this token is discovered automatically by {@link Application.listen}.
 */
export const TRANSPORT: Token<Transport> = token<Transport>("Transport")

/** Reports whether a resolved instance satisfies the transport contract. */
export function isTransport(value: unknown): value is Transport {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Transport).listen === "function" &&
    typeof (value as Transport).close === "function"
  )
}
