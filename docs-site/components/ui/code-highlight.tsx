"use client"

import { Fragment } from "react"
import { cn } from "@/lib/utils"

interface Token {
  readonly id: string
  readonly kind:
    | "plain"
    | "keyword"
    | "string"
    | "comment"
    | "type"
    | "decorator"
    | "number"
    | "punct"
  readonly value: string
}

const KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "class",
  "extends",
  "implements",
  "interface",
  "type",
  "const",
  "let",
  "var",
  "function",
  "async",
  "await",
  "return",
  "new",
  "if",
  "else",
  "throw",
  "try",
  "catch",
  "finally",
  "static",
  "readonly",
  "private",
  "public",
  "as",
  "true",
  "false",
])

function tokenizeLine(line: string): readonly Token[] {
  const trimmed = line.trimStart()
  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("✔") ||
    trimmed.startsWith("→")
  ) {
    return [{ id: "comment-0", kind: "comment", value: line }]
  }

  const regex =
    /(@[A-Za-z_]\w*|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|`[^`\\]*(?:\\.[^`\\]*)*`|\b\d+(?:\.\d+)?(?:ms|k)?\b|\b[A-Z][A-Za-z0-9_]*\b|\b[a-z_][A-Za-z0-9_]*\b|[{}()[\].,:;=<>/+\-*|!?&]+|\s+)/g
  const tokens: Token[] = []
  let match: RegExpExecArray | null = regex.exec(line)
  let lastIndex = 0
  let seq = 0

  while (match !== null) {
    if (match.index > lastIndex) {
      seq += 1
      tokens.push({ id: `tok-${seq}`, kind: "plain", value: line.slice(lastIndex, match.index) })
    }
    const text = match[0]
    let kind: Token["kind"] = "plain"

    if (text.startsWith("@")) kind = "decorator"
    else if (text.startsWith('"') || text.startsWith("'") || text.startsWith("`")) kind = "string"
    else if (/^\d/.test(text)) kind = "number"
    else if (KEYWORDS.has(text)) kind = "keyword"
    else if (/^[A-Z]/.test(text)) kind = "type"
    else if (/^[{}()[\].,:;=<>/+\-*|!?&]+$/.test(text)) kind = "punct"

    seq += 1
    tokens.push({ id: `tok-${seq}`, kind, value: text })
    lastIndex = regex.lastIndex
    match = regex.exec(line)
  }

  if (lastIndex < line.length) {
    seq += 1
    tokens.push({ id: `tok-${seq}`, kind: "plain", value: line.slice(lastIndex) })
  }
  return tokens
}

const TOKEN_CLASSES: Record<Token["kind"], string> = {
  plain: "text-[var(--tok-plain)]",
  keyword: "text-[var(--tok-keyword)]",
  string: "text-[var(--tok-string)]",
  comment: "text-[var(--tok-comment)] italic",
  type: "text-[var(--tok-type)]",
  decorator: "text-[var(--tok-decorator)]",
  number: "text-[var(--tok-number)]",
  punct: "text-[var(--tok-punct)]",
}

/** Multi-token syntax highlighter for interactive code showcase panels & diffs. */
export function CodeHighlight({
  code,
  className,
  showLineNumbers = false,
}: {
  code: string
  className?: string
  showLineNumbers?: boolean
}) {
  const lines = code
    .split("\n")
    .map((raw, idx) => ({ id: `l-${idx}-${raw.slice(0, 12)}`, raw, num: idx + 1 }))

  return (
    <pre
      className={cn(
        "overflow-x-auto bg-code-well p-4 font-code text-xs leading-6 text-[var(--tok-plain)]",
        className,
      )}
    >
      <code>
        {lines.map((line) => (
          <div key={line.id} className="whitespace-pre">
            {showLineNumbers ? (
              <span className="mr-4 inline-block w-5 select-none text-right text-ink-faint">
                {line.num}
              </span>
            ) : null}
            {tokenizeLine(line.raw).map((tok) => (
              <Fragment key={`${line.id}-${tok.id}`}>
                <span className={TOKEN_CLASSES[tok.kind]}>{tok.value}</span>
              </Fragment>
            ))}
          </div>
        ))}
      </code>
    </pre>
  )
}
