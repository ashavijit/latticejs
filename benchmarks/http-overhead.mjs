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
    let settled = false

    const stop = () =>
      new Promise((resolveExit) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolveExit()
          return
        }
        child.once("exit", () => resolveExit())
        child.kill("SIGTERM")
      })

    child.stdout.on("data", (chunk) => {
      if (settled) return
      buffer += String(chunk)
      const match = buffer.match(/READY (?:[\d.]+ [\d.]+ )?(\S+)\r?\n/)
      if (match) {
        settled = true
        resolve({ url: match[1], stop })
      }
    })
    child.once("error", (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
    child.once("exit", (code, signal) => {
      if (settled) return
      settled = true
      reject(new Error(`${script} exited (code=${code}, signal=${signal}) before READY`))
    })
  })
}

async function measure(url, path) {
  const result = await autocannon({
    url: `${url}${path}`,
    connections: CONNECTIONS,
    duration: DURATION,
    pipelining: 1,
  })
  if (result.non2xx > 0 || result.errors > 0 || result.timeouts > 0) {
    throw new Error(
      `Benchmark errors from ${url}${path}: non2xx=${result.non2xx}, errors=${result.errors}, timeouts=${result.timeouts}`,
    )
  }
  return { rps: result.requests.average, p99: result.latency.p99 }
}

// Best of two samples per server: a single 5-second window on a busy machine (or a shared
// CI runner) swings by ±15%, and the peak is the honest read of what each server can do —
// applied identically to all three, so the ratio stays fair.
async function server(script, path) {
  const handle = await boot(script)
  try {
    const first = await measure(handle.url, path)
    const second = await measure(handle.url, path)
    return first.rps >= second.rps ? first : second
  } finally {
    await handle.stop()
  }
}

async function scenario(name, path) {
  const raw = await server("./servers/raw-node.mjs", path)
  const lattice = await server("./servers/lattice-app.mjs", path)
  const fastify = await server("./servers/fastify-app.mjs", path)

  const overhead = 1 - lattice.rps / raw.rps
  const fastifyOverhead = 1 - fastify.rps / raw.rps
  console.log(
    "  %s  raw %s (p99 %sms) · lattice %s (%s%%, p99 %sms) · fastify %s (%s%%, p99 %sms)  req/s",
    name.padEnd(8),
    Math.round(raw.rps).toLocaleString(),
    raw.p99.toFixed(1),
    Math.round(lattice.rps).toLocaleString(),
    (overhead * 100).toFixed(1),
    lattice.p99.toFixed(1),
    Math.round(fastify.rps).toLocaleString(),
    (fastifyOverhead * 100).toFixed(1),
    fastify.p99.toFixed(1),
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
