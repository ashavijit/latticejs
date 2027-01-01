import { type Container, implementsHook } from "latticejs-core"
import type { HttpContext } from "../context/http-context.js"

export interface HealthOptions {
  /** Base path. The three endpoints hang off it. */
  path?: string
  /** Budget per individual check, in milliseconds. */
  timeoutMs?: number
}

export type CheckStatus = "healthy" | "unhealthy" | "timeout"

export interface HealthReport {
  readonly status: "healthy" | "unhealthy" | "shutting-down"
  readonly checks: Readonly<Record<string, CheckStatus>>
}

/** Shared mutable wiring between the plugin's setup (routes) and start (container). */
export interface HealthState {
  container: Container | undefined
  shuttingDown: boolean
}

/**
 * Runs every provider's `onHealthCheck` with a per-check budget.
 *
 * A checker that hangs is reported as `timeout` rather than hanging the probe: a readiness
 * endpoint that never answers gets the pod killed for the wrong reason.
 */
export async function runHealthChecks(
  container: Container,
  timeoutMs: number,
): Promise<Readonly<Record<string, CheckStatus>>> {
  const instances = await container.instances()
  const checks: Record<string, CheckStatus> = {}

  await Promise.all(
    instances
      .filter((entry) => implementsHook(entry.instance, "onHealthCheck"))
      .map(async (entry) => {
        let checkPromise: Promise<boolean>
        try {
          checkPromise = Promise.resolve(
            (entry.instance as { onHealthCheck(): boolean | Promise<boolean> }).onHealthCheck(),
          )
        } catch {
          checks[entry.node.name] = "unhealthy"
          return
        }
        checks[entry.node.name] = await withTimeout(checkPromise, timeoutMs)
      }),
  )

  return checks
}

async function withTimeout(check: Promise<boolean>, timeoutMs: number): Promise<CheckStatus> {
  let timer: NodeJS.Timeout | undefined

  const verdict = await Promise.race([
    check.then(
      (healthy) => (healthy ? "healthy" : "unhealthy") as CheckStatus,
      () => "unhealthy" as CheckStatus,
    ),
    new Promise<CheckStatus>((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs)
      timer.unref?.()
    }),
  ])

  if (timer !== undefined) clearTimeout(timer)
  return verdict
}

/** Builds the three probe handlers over the shared state. */
export function healthHandlers(
  state: HealthState,
  timeoutMs: number,
): {
  live: () => { status: string }
  ready: (context: HttpContext) => Promise<HealthReport>
  full: (context: HttpContext) => Promise<HealthReport>
} {
  const report = async (): Promise<HealthReport> => {
    if (state.shuttingDown) return { status: "shutting-down", checks: {} }
    if (state.container === undefined) return { status: "unhealthy", checks: {} }

    const checks = await runHealthChecks(state.container, timeoutMs)
    const healthy = Object.values(checks).every((status) => status === "healthy")
    return { status: healthy ? "healthy" : "unhealthy", checks }
  }

  return {
    /** Liveness: the process is up and the event loop turns. Nothing else. */
    live: (): { status: string } => ({ status: "live" }),

    /** Readiness: every registered check passes and we are not draining. */
    ready: async (context: HttpContext): Promise<HealthReport> => {
      const result = await report()
      if (result.status !== "healthy") context.response.status(503)
      return result
    },

    /** The full report, for humans and dashboards. */
    full: async (context: HttpContext): Promise<HealthReport> => {
      const result = await report()
      if (result.status !== "healthy") context.response.status(503)
      return result
    },
  }
}
