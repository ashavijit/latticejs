import { color, padVisible, visibleLength } from "./color.js"

export interface Column<T> {
  readonly header: string
  readonly value: (row: T) => string
  readonly align?: "left" | "right"
  /** Truncate to this many visible characters, with an ellipsis. */
  readonly maxWidth?: number
}

export interface TableOptions {
  /** Printed instead of the table when there are no rows. */
  readonly empty?: string
  /** Indent every line by this many spaces. */
  readonly indent?: number
}

/**
 * Renders rows as an aligned table.
 *
 * Widths are measured by visible length, so coloured cells line up rather than being pushed
 * out by their escape sequences.
 */
export function table<T>(
  rows: readonly T[],
  columns: readonly Column<T>[],
  options: TableOptions = {},
): string {
  const indent = " ".repeat(options.indent ?? 0)
  if (rows.length === 0) return `${indent}${color.dim(options.empty ?? "Nothing to show.")}`

  const cells = rows.map((row) =>
    columns.map((column) => truncate(column.value(row), column.maxWidth)),
  )

  const widths = columns.map((column, index) =>
    Math.max(
      visibleLength(column.header),
      ...cells.map((row) => visibleLength(row[index] as string)),
    ),
  )

  const header = columns
    .map((column, index) => color.dim(pad(column.header, widths[index] as number, column.align)))
    .join("  ")

  const body = cells.map((row) =>
    row
      .map((cell, index) => pad(cell, widths[index] as number, columns[index]?.align))
      .join("  ")
      .trimEnd(),
  )

  return [`${indent}${header.trimEnd()}`, ...body.map((line) => `${indent}${line}`)].join("\n")
}

/** Renders a nested structure as a box-drawing tree. */
export interface TreeNode {
  readonly label: string
  readonly children?: readonly TreeNode[]
}

/** Renders a tree with box-drawing connectors. */
export function tree(nodes: readonly TreeNode[], prefix = ""): string {
  const lines: string[] = []

  nodes.forEach((node, index) => {
    const last = index === nodes.length - 1
    lines.push(`${prefix}${color.gray(last ? "└── " : "├── ")}${node.label}`)

    if (node.children !== undefined && node.children.length > 0) {
      lines.push(tree(node.children, `${prefix}${color.gray(last ? "    " : "│   ")}`))
    }
  })

  return lines.join("\n")
}

function pad(text: string, width: number, align: "left" | "right" = "left"): string {
  if (align === "right") return " ".repeat(Math.max(0, width - visibleLength(text))) + text
  return padVisible(text, width)
}

const ESC = "\u001B"

function truncate(text: string, maxWidth: number | undefined): string {
  if (maxWidth === undefined || visibleLength(text) <= maxWidth) return text
  const limit = Math.max(1, maxWidth - 1)
  let out = ""
  let visible = 0
  let index = 0
  let sawAnsi = false

  while (index < text.length && visible < limit) {
    if (text[index] === ESC && text[index + 1] === "[") {
      const end = text.indexOf("m", index + 2)
      if (end !== -1) {
        out += text.slice(index, end + 1)
        sawAnsi = true
        index = end + 1
        continue
      }
    }
    out += text[index] as string
    visible += 1
    index += 1
  }

  return sawAnsi ? `${out}…${ESC}[0m` : `${out}…`
}
