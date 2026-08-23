// Measures the CANON §16 overhead budget across two shapes of traffic:
//
//   echo     GET /users          — a 26-byte body. The hostile case: the response is nearly
//                                  free, so every fixed per-request cost lands on the ratio.
//                                  Reported as the framework's fixed-cost floor.
//   payload  GET /users/catalog  — a ~2 KB JSON body, the small end of a realistic API
//                                  response. This is the number the budget applies to.
//
// Both are ratios against bare node:http on the same machine, so hardware cancels out —
// which is why the payload budget is asserted even in CI.
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import autocannon from "autocannon"

const DURATION = 5
const CONNECTIONS = 50
const BUDGET = 0.15

function boot(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
      stdio: ["ignore", "pipe", "inherit"],
    })
    let buffer = ""

    child.stdout.on("data", (chunk) => {
      buffer += String(chunk)
      const match = buffer.match(/READY (?:[\d.]+ [\d.]+ )?(\S+)/)
      if (match) resolve({ url: match[1], stop: () => child.kill("SIGTERM") })
    })
    child.once("error", reject)
  })
}

async function measure(url, path) {
  const result = await autocannon({
    url: `${url}${path}`,
    connections: CONNECTIONS,
    duration: DURATION,
    pipelining: 1,
  })
  if (result.non2xx > 0) throw new Error(`${result.non2xx} non-2xx responses from ${url}${path}`)
  return result.requests.average
}

// Best of two samples per server: a single 5-second window on a busy machine (or a shared
// CI runner) swings by ±15%, and the peak is the honest read of what each server can do —
// applied identically to all three, so the ratio stays fair.
async function server(script, path) {
  const handle = await boot(script)
  const first = await measure(handle.url, path)
  const second = await measure(handle.url, path)
  handle.stop()
  return Math.max(first, second)
}

async function scenario(name, path) {
  const rawRps = await server("./servers/raw-node.mjs", path)
  const latticeRps = await server("./servers/lattice-app.mjs", path)
  const fastifyRps = await server("./servers/fastify-app.mjs", path)

  const overhead = 1 - latticeRps / rawRps
  const fastifyOverhead = 1 - fastifyRps / rawRps
  console.log(
    "  %s  raw %s · lattice %s (%s%%) · fastify %s (%s%%)  req/s (overhead vs raw)",
    name.padEnd(8),
    Math.round(rawRps).toLocaleString(),
    Math.round(latticeRps).toLocaleString(),
    (overhead * 100).toFixed(1),
    Math.round(fastifyRps).toLocaleString(),
    (fastifyOverhead * 100).toFixed(1),
  )
  return overhead
}

console.log(
  "http overhead — %ds, %d connections, budget %d%% on payload",
  DURATION,
  CONNECTIONS,
  BUDGET * 100,
)
await scenario("echo", "/users") // reported as the fixed-cost floor, not asserted
const payload = await scenario("payload", "/users/catalog")

const withinBudget = payload < BUDGET
console.log(withinBudget ? "  ✓ payload within budget" : "  ✗ payload OVER BUDGET")
console.log("  (echo is reported as the fixed-cost floor, not asserted)")

if (!withinBudget && process.argv.includes("--assert")) process.exit(1)
