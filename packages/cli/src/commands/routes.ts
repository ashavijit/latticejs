import type { RouteNode } from "@latticejs/core"
import { defineCommand, ExitCode } from "../command.js"
import { inspectProject, loadProject } from "../project/project.js"
import { color } from "../ui/color.js"
import { table } from "../ui/table.js"

const METHOD_COLOR: Readonly<Record<string, (text: string) => string>> = {
  GET: color.green,
  POST: color.yellow,
  PUT: color.blue,
  PATCH: color.magenta,
  DELETE: color.red,
}

/** Lists the routing table exactly as the runtime will serve it. */
export const routesCommand = defineCommand({
  name: "routes",
  summary: "List every HTTP route.",
  description:
    "Reads the routing table out of the Application Graph, so what is listed is what the server will actually match — including the contracts each route validates.",
  flags: {
    method: {
      type: "string",
      short: "m",
      placeholder: "GET",
      description: "Only routes for this method.",
    },
    filter: {
      type: "string",
      placeholder: "text",
      description: "Only routes whose path contains this.",
    },
    contracts: { type: "boolean", default: true, description: "Show the contract columns." },
  },
  examples: ["lattice routes", "lattice routes --method=POST", "lattice routes --json"],

  async run({ args, cwd, out, json }) {
    const project = await loadProject(cwd)
    const { graph } = await inspectProject(project)

    const method = (args.flags["method"] as string | undefined)?.toUpperCase()
    const needle = args.flags["filter"] as string | undefined

    const routes = [...graph.routes]
      .filter((route) => method === undefined || route.method === method)
      .filter((route) => needle === undefined || route.path.includes(needle))
      .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))

    if (args.flags["json"] === true) {
      json(routes)
      return ExitCode.Ok
    }

    out()
    out(
      table(
        routes,
        [
          { header: "METHOD", value: (route) => paint(route.method) },
          { header: "PATH", value: (route) => color.bold(route.path) },
          { header: "HANDLER", value: (route) => handlerOf(route) },
          ...(args.flags["contracts"] === false
            ? []
            : [
                { header: "BODY", value: (route: RouteNode) => contract(route, "body") },
                { header: "PARAMS", value: (route: RouteNode) => contract(route, "params") },
                { header: "QUERY", value: (route: RouteNode) => contract(route, "query") },
                { header: "RESPONSE", value: (route: RouteNode) => contract(route, "response") },
              ]),
        ],
        { indent: 2, empty: "No routes. Is @latticejs/http imported in your root module?" },
      ),
    )
    out()
    out(color.dim(`  ${routes.length} route${routes.length === 1 ? "" : "s"}`))
    out()

    return ExitCode.Ok
  },
})

function paint(method: string): string {
  return (METHOD_COLOR[method] ?? color.gray)(method.padEnd(6))
}

function handlerOf(route: RouteNode): string {
  const controller = route.controller?.split("/").pop()
  return controller === undefined ? color.gray(route.handler) : `${controller}.${route.handler}`
}

function contract(route: RouteNode, part: "body" | "params" | "query" | "response"): string {
  const name = route.contracts[part]
  return name === undefined ? color.gray("—") : color.cyan(name)
}
