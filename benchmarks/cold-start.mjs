// Measures the CANON §16 cold-start budget: Application.create + listen for the MVP app in
// under 100 ms. Median of several spawns; the framework figure excludes Node's own boot,
// which we report alongside but do not own.
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const appPath = fileURLToPath(new URL("./servers/lattice-app.mjs", import.meta.url))
const RUNS = 7
const BUDGET_MS = 100

function once(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"] })
    let buffer = ""
    let ready

    child.stdout.on("data", (chunk) => {
      if (ready !== undefined) return
      buffer += String(chunk)
      const match = buffer.match(/READY ([\d.]+) ([\d.]+) (\S+)\r?\n/)
      if (match) {
        ready = { framework: Number(match[1]), total: Number(match[2]) }
        child.kill("SIGTERM")
      }
    })

    child.once("error", reject)
    child.once("exit", (code, signal) => {
      if (ready !== undefined) {
        resolve(ready)
      } else {
        reject(new Error(`app exited (code=${code}, signal=${signal}) before READY`))
      }
    })
  })
}

const samples = []
for (let run = 0; run < RUNS; run += 1) samples.push(await once(process.execPath, [appPath]))

const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const framework = median(samples.map((sample) => sample.framework))
const total = median(samples.map((sample) => sample.total))

console.log("cold start — MVP application, median of %d runs", RUNS)
console.log("  framework (create + listen)  %sms   budget %dms", framework.toFixed(1), BUDGET_MS)
console.log("  total (incl. node boot)      %sms", total.toFixed(1))

const withinBudget = framework < BUDGET_MS
console.log(withinBudget ? "  ✓ within budget" : "  ✗ OVER BUDGET")

// Absolute times are meaningless on shared CI runners, so the budget only gates local runs.
if (!withinBudget && process.env.CI === undefined) process.exit(1)
