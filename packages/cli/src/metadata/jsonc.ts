/**
 * Strips `//` and block comments from JSON text.
 *
 * String contents are left alone, so a `//` inside a URL survives. Comments are replaced with
 * spaces rather than removed, which keeps every character offset intact — a parse error still
 * points at the right column.
 */
export function stripJsonComments(text: string): string {
  let result = ""
  let index = 0
  let inString = false
  let inLine = false
  let inBlock = false

  while (index < text.length) {
    const char = text[index] as string
    const next = text[index + 1]

    if (inLine) {
      if (char === "\n") {
        inLine = false
        result += char
      } else {
        result += " "
      }
      index += 1
      continue
    }

    if (inBlock) {
      if (char === "*" && next === "/") {
        inBlock = false
        result += "  "
        index += 2
        continue
      }
      result += char === "\n" ? char : " "
      index += 1
      continue
    }

    if (inString) {
      result += char
      if (char === "\\") {
        result += text[index + 1] ?? ""
        index += 2
        continue
      }
      if (char === '"') inString = false
      index += 1
      continue
    }

    if (char === '"') {
      inString = true
      result += char
      index += 1
      continue
    }

    if (char === "/" && next === "/") {
      inLine = true
      result += "  "
      index += 2
      continue
    }

    if (char === "/" && next === "*") {
      inBlock = true
      result += "  "
      index += 2
      continue
    }

    result += char
    index += 1
  }

  if (inBlock) {
    throw new SyntaxError("Unterminated block comment in JSONC input.")
  }

  return result
}

/** Parses JSON that may carry comments. */
export function parseJsonc<T>(text: string): T {
  return JSON.parse(stripJsonComments(text)) as T
}
