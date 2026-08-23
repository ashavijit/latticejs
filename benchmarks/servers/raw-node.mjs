// The floor: bare node:http doing the same WORK — including per-request JSON
// serialization, which any dynamic API pays. Caching the serialized body would measure a
// static file server, not a baseline.
import { createServer } from "node:http"

const users = [{ id: 1, name: "Avijit" }]
const catalog = Array.from({ length: 24 }, (_, index) => ({
  id: `item-${index}`,
  name: `Product ${index}`,
  price: 1999 + index,
  tags: ["new", "featured"],
  stock: { warehouse: "BLR", count: 40 + index },
}))

const server = createServer((request, response) => {
  const body = JSON.stringify(request.url === "/users/catalog" ? catalog : users)
  response.writeHead(200, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  })
  response.end(body)
})

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address()
  process.stdout.write(`READY http://127.0.0.1:${port}\n`)
})

process.on("SIGTERM", () => server.close(() => process.exit(0)))
