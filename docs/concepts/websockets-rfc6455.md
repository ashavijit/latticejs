# RFC 6455 WebSockets

LatticeJS ships a zero-dependency RFC 6455 WebSocket engine sharing the same port, auth hooks, and Application Graph as HTTP routes.

**Package:** `latticejs-http` · **Exports:** `defineSocket`, `SocketHub`, `WebSocketConnection`, `SOCKETS`, `acceptKey`

---

## Defining a socket channel

Use `defineSocket()` to declare path matching, pre-upgrade handshake authorization, room join/broadcast helpers, and structured message handlers:

```ts
import { defineSocket, HttpModule } from "latticejs-http"

export const OrdersSocket = defineSocket({
  path: "/ws/orders",
  onConnect: async (ctx) => {
    await ctx.join("orders")
  },
  onMessage: async (ctx, message) => {
    ctx.hub.broadcast("orders", message)
  },
})

HttpModule.forRoot({ port: 3002, sockets: [OrdersSocket] })
```

---

## Rooms, hub pushes & adapter compatibility

- Inject `SOCKETS` (`SocketHub`) anywhere in services or event handlers to push live updates to connected rooms without coupling domain logic to raw sockets.
- Handshake authorization runs **before** completing the `101 Switching Protocols` upgrade, rejecting unauthorized upgrades cleanly with `401` / `403`.
- Works identically on Node's `NodeHttpAdapter` and `latticejs-adapter-fastify` (`onUpgrade` bridge).
