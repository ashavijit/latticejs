// Reference point: Fastify with a plain handler — no schema, no hooks — the fastest
// mainstream Node framework, for calibrating what "overhead over raw" is achievable at all.
import Fastify from "fastify"

const users = [{ id: 1, name: "Avijit" }]
const catalog = Array.from({ length: 24 }, (_, index) => ({
  id: `item-${index}`,
  name: `Product ${index}`,
  price: 1999 + index,
  tags: ["new", "featured"],
  stock: { warehouse: "BLR", count: 40 + index },
}))

const app = Fastify({ logger: false })
app.get("/users", async () => users)
app.get("/users/catalog", async () => catalog)

const address = await app.listen({ port: 0, host: "127.0.0.1" })
process.stdout.write(`READY ${address}\n`)

process.on("SIGTERM", () => {
  void app.close().then(() => process.exit(0))
})
