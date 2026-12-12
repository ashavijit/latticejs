// The MVP application in the decorator-free API — plain JavaScript, no compile step, which
// is itself the point: the declarative surface runs anywhere Node runs.
//
// Prints one line the harness parses:  READY <framework-ms> <total-ms> <url>
// framework-ms covers Application.create + listen; total-ms includes Node's own boot.
import { performance } from "node:perf_hooks"

const frameworkStart = performance.now()

const { Application, defineModule, defineService } = await import("@latticejs/core")
const { HttpModule, routes } = await import("@latticejs/http")

const USERS = [{ id: 1, name: "Avijit" }]

const CATALOG = Array.from({ length: 24 }, (_, index) => ({
  id: `item-${index}`,
  name: `Product ${index}`,
  price: 1999 + index,
  tags: ["new", "featured"],
  stock: { warehouse: "BLR", count: 40 + index },
}))

const UserService = defineService({
  name: "UserService",
  factory: () => ({ findAll: () => USERS, catalog: () => CATALOG }),
})

// Resolved once, exactly as constructor injection in a controller would be — a handler
// that hits the container on every request is measuring its own choice, not the pipeline.
let users
const api = routes("/users")
  .get("/", async (ctx) => {
    users ??= await ctx.container.resolve(UserService)
    return users.findAll()
  })
  .get("/catalog", async (ctx) => {
    users ??= await ctx.container.resolve(UserService)
    return users.catalog()
  })

const AppModule = defineModule({
  name: "app",
  imports: [HttpModule.forRoot({ routes: [api] })],
  providers: [UserService],
  exports: [UserService],
})

const app = await Application.create(AppModule, { silent: true, shutdownHooks: false })
const [address] = await app.listen(0, "127.0.0.1")

const frameworkMs = performance.now() - frameworkStart
const totalMs = process.uptime() * 1000

process.stdout.write(`READY ${frameworkMs.toFixed(1)} ${totalMs.toFixed(1)} ${address.url}\n`)

process.on("SIGTERM", () => {
  void app.close().then(() => process.exit(0))
})
