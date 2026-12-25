# RFC 6455 WebSockets

LatticeJS ships an authentic, zero-dependency **RFC 6455 WebSocket** runtime sharing the same port, auth lifecycle, Application Graph IR, AsyncAPI 3.0 emission, and graceful shutdown drain as HTTP controllers.

**Package:** `latticejs-http` · **Exports:** `defineSocket`, `SocketHub`, `WebSocketConnection`, `SOCKETS`, `acceptKey`

---

## 1. Defining Socket Channels (`defineSocket`)

Declare real-time endpoints declaratively with pre-handshake authorization, typed room management, and structured frame callbacks:

```ts
import { defineSocket, HttpModule } from "latticejs-http"

export const OrdersSocket = defineSocket({
  path: "/ws/orders",
  authorize: async (ctx) => Boolean(ctx.headers["authorization"]),
  onConnect: async (conn) => {
    await conn.join("orders:live")
    conn.sendJson({ status: "connected" })
  },
  onMessage: async (conn, data) => {
    conn.hub.broadcast("orders:live", data)
  },
})

HttpModule.forRoot({
  port: 3002,
  sockets: [OrdersSocket],
})
```

---

## 2. Server Push Across Services via `SOCKETS`

Inject `SOCKETS` (`SocketHub`) into any domain service, event listener, or workflow step to push live notifications to connected browser clients without passing raw socket handles around business logic:

```ts
import { Injectable } from "latticejs-core"
import { OnEvent } from "latticejs-events"
import { SOCKETS, type SocketHub } from "latticejs-http"

@Injectable()
export class OrderProjectionHandlers {
  static deps = [SOCKETS]
  constructor(private readonly sockets: SocketHub) {}

  @OnEvent(OrderFulfilled)
  notifyClients(payload: { orderId: string }) {
    this.sockets.broadcast("orders:live", JSON.stringify({ event: "fulfilled", ...payload }))
  }
}
```

---

## 3. Protocol Correctness & Adapter Support

- **Authorize before handshake:** Requests rejected by `authorize()` receive `401`/`403` before switching protocols cleanly (`101 Switching Protocols` + SHA-1 `acceptKey`).
- **Frame integrity & clean close codes:** Supports ping/pong keep-alives, fragmented message frames, and proper close reason propagation during server drain (`app.close()`).
- **Adapter compatibility:** Works identically under default `NodeHttpAdapter` and `latticejs-adapter-fastify` via `onUpgrade` hook bridging, and documents socket channels automatically inside `lattice asyncapi`.
