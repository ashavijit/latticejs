import type { ApplicationGraph, GraphIssue } from "@latticejs/core"
import { type DoctorFinding, runDoctor } from "@latticejs/devtools"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color, symbol } from "../ui/color.js"

/** One thing doctor checked. */
interface Check {
  readonly label: string
  readonly status: "pass" | "info" | "warn" | "fail"
  readonly detail?: string
  readonly fix?: string
}

/** Validates an application and reports what it found. */
export const doctorCommand = defineCommand({
  name: "doctor",
  summary: "Check an application for problems.",
  description:
    "Builds the graph, runs every validation rule, and reports what it found. Exits 3 when there are warnings and 1 when the application cannot start, so CI can treat the two differently.",
  flags: {
    strict: { type: "boolean", description: "Treat warnings as failures." },
  },
  examples: ["lattice doctor", "lattice doctor --strict", "lattice doctor --json"],

  async run({ args, cwd, out, err, json }) {
    const project = await loadProject(cwd)
    const checks: Check[] = []

    let graph: ApplicationGraph | undefined
    let issues: readonly GraphIssue[] = []
    let advisories: readonly DoctorFinding[] = []

    checks.push({ label: "Configuration found", status: "pass", detail: project.configPath })

    try {
      const inspected = await inspectProject(project, { allowInvalid: true })
      graph = inspected.graph
      issues = inspected.issues
      checks.push({ label: "Application graph builds", status: "pass" })
    } catch (error) {
      const failure = error as { message?: string; fix?: string }
      checks.push({
        label: "Application graph builds",
        status: "fail",
        detail: failure.message ?? String(error),
        ...(failure.fix === undefined ? {} : { fix: failure.fix }),
      })
    }

    if (graph !== undefined) {
      const errors = issues.filter((issue) => issue.severity === "error")
      const warnings = issues.filter((issue) => issue.severity === "warning")

      checks.push({
        label: "No circular dependencies",
        status: errors.some((issue) => issue.rule === "circular-dependency") ? "fail" : "pass",
      })
      checks.push({
        label: "No widened scopes",
        status: errors.some((issue) => issue.rule === "scope-widening") ? "fail" : "pass",
      })
      checks.push({
        label: "Every dependency resolves",
        status: errors.some((issue) => issue.rule === "unresolved-dependency") ? "fail" : "pass",
      })

      for (const issue of errors) {
        checks.push({ label: issue.message, status: "fail", fix: issue.fix })
      }

      for (const issue of warnings) {
        checks.push({ label: issue.message, status: "warn", fix: issue.fix })
      }

      advisories = runDoctor(graph)
      for (const finding of advisories) {
        checks.push({
          label: finding.message,
          status: finding.severity === "warning" ? "warn" : "info",
          detail: finding.rule,
          fix: finding.fix,
        })
      }

      checks.push(...routeChecks(graph))
    }

    if (args.flags["json"] === true) {
      json({ checks, issues, advisories })
      return verdict(checks, args.flags["strict"] === true)
    }

    out()
    for (const check of checks) {
      const glyph =
        check.status === "pass"
          ? symbol.success()
          : check.status === "info"
            ? symbol.info()
            : check.status === "warn"
              ? symbol.warning()
              : symbol.failure()
      out(
        `  ${glyph} ${check.label}${check.detail === undefined ? "" : color.dim(` ${check.detail}`)}`,
      )
      if (check.fix !== undefined) out(`      ${color.gray(check.fix)}`)
    }

    const failures = checks.filter((check) => check.status === "fail").length
    const warnings = checks.filter((check) => check.status === "warn").length

    out()
    if (failures > 0) {
      err(
        color.red(
          `  ${failures} problem${failures === 1 ? "" : "s"} would stop this application starting.`,
        ),
      )
    } else if (warnings > 0) {
      out(
        color.yellow(`  ${warnings} warning${warnings === 1 ? "" : "s"}. The application starts.`),
      )
    } else {
      out(color.green("  Everything checks out."))
    }
    out()

    return verdict(checks, args.flags["strict"] === true)
  },
})

function routeChecks(graph: ApplicationGraph): Check[] {
  const checks: Check[] = []
  const unvalidated = graph.routes.filter(
    (route) =>
      (route.method === "POST" || route.method === "PUT" || route.method === "PATCH") &&
      route.contracts.body === undefined,
  )

  if (unvalidated.length > 0) {
    checks.push({
      label: `${unvalidated.length} route${unvalidated.length === 1 ? "" : "s"} accept a body with no contract`,
      status: "warn",
      detail: unvalidated.map((route) => `${route.method} ${route.path}`).join(", "),
      fix: "Declare a body contract with @Contract({ body }) so the payload is validated before your handler sees it.",
    })
  }

  return checks
}

function verdict(checks: readonly Check[], strict: boolean): ExitCode {
  if (checks.some((check) => check.status === "fail")) return ExitCode.Failure
  if (strict && checks.some((check) => check.status === "warn")) return ExitCode.Failure
  return checks.some((check) => check.status === "warn") ? ExitCode.Diagnostics : ExitCode.Ok
}
