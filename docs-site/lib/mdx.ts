import type { Root } from "mdast"
import { compileMDX } from "next-mdx-remote/rsc"
import rehypePrettyCode from "rehype-pretty-code"
import rehypeRaw from "rehype-raw"
import rehypeSlug from "rehype-slug"
import remarkGfm from "remark-gfm"
import { visit } from "unist-util-visit"
import { mdxComponents } from "@/components/mdx/mdx-components"
import { resolveDocHref } from "@/lib/content"

/**
 * The one MDX pipeline.
 *
 * Compiled in markdown mode (`format: "md"`), which keeps the MDX toolchain — component
 * mapping, plugins, RSC output — while parsing content as plain CommonMark. That matters
 * because the framework docs discuss generics in prose (`Repository<T>`), which the JSX
 * parser would otherwise read as a component.
 *
 * Feature coverage is GitHub's: CommonMark plus GFM (tables, strikethrough, task lists,
 * autolinks, footnotes) plus embedded HTML, which `rehype-raw` folds back into the tree so
 * a `<details>` block in a source file renders as a real disclosure rather than vanishing.
 */
export async function renderDoc(source: string) {
  const { content } = await compileMDX({
    source,
    components: mdxComponents,
    options: {
      parseFrontmatter: false,
      mdxOptions: {
        format: "md",
        // Required for rehype-raw: without it the HTML never reaches the hast tree.
        remarkRehypeOptions: { allowDangerousHtml: true },
        remarkPlugins: [
          remarkGfm,
          remarkDocLinks,
          remarkAsciiDiagrams,
          remarkCallouts,
          // Last, so diagram sources are never touched by the ASCII normalizer.
          remarkMermaid,
        ],
        rehypePlugins: [
          // Runs first so embedded HTML is parsed before ids and highlighting are applied.
          rehypeRaw,
          rehypeSlug,
          [
            rehypePrettyCode,
            {
              // Both themes are emitted as CSS variables on every token; `globals.css`
              // picks one by `data-theme`, so switching modes needs no re-render.
              theme: { dark: "vesper", light: "github-light" },
              keepBackground: false,
              defaultLang: { block: "ts", inline: "ts" },
            },
          ],
        ],
      },
    },
  })

  return content
}

/**
 * Lifts `mermaid` fences out of the code path.
 *
 * Runs before highlighting, so the syntax highlighter never sees them: the node becomes a
 * plain `div` carrying the diagram source, which the element map turns into the renderer.
 */
function remarkMermaid() {
  return (tree: Root): void => {
    visit(tree, "code", (node, index, parent) => {
      if (node.lang !== "mermaid") return
      if (parent === undefined || parent === null || index === undefined || index === null) return

      parent.children[index] = {
        type: "html",
        value: `<div data-mermaid="${escapeAttribute(node.value)}"></div>`,
      } as never
    })
  }
}

/**
 * Turns a blockquote opening with a keyword into a callout.
 *
 * `> **Note:** …` is how these docs already write asides, so the marker is the existing
 * convention rather than a new syntax to learn. The kind lands as a data attribute and
 * the stylesheet does the rest.
 */
function remarkCallouts() {
  const KINDS = ["note", "tip", "warning", "caution", "important"]

  return (tree: Root): void => {
    visit(tree, "blockquote", (node) => {
      const firstParagraph = node.children[0]
      if (firstParagraph?.type !== "paragraph") return

      const lead = firstParagraph.children[0]
      if (lead?.type !== "strong") return

      const label = lead.children
        .map((child) => ("value" in child ? child.value : ""))
        .join("")
        .replace(/:$/, "")
        .trim()
        .toLowerCase()

      if (!KINDS.includes(label)) return

      node.data = {
        ...node.data,
        hProperties: { ...(node.data?.hProperties ?? {}), "data-callout": label },
      }
    })
  }
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/**
 * Box-drawing characters, mapped to ASCII of the same width.
 *
 * Every replacement is exactly one ASCII character, so column alignment is preserved by
 * construction — which is the entire point.
 */
const BOX_DRAWING: Readonly<Record<string, string>> = {
  "─": "-",
  "━": "-",
  "═": "-",
  "╌": "-",
  "╍": "-",
  "┄": "-",
  "┅": "-",
  "┈": "-",
  "┉": "-",
  "│": "|",
  "┃": "|",
  "║": "|",
  "╎": "|",
  "╏": "|",
  "┆": "|",
  "┇": "|",
  "┊": "|",
  "┋": "|",
  "┌": "+",
  "┏": "+",
  "╔": "+",
  "╭": "+",
  "┐": "+",
  "┓": "+",
  "╗": "+",
  "╮": "+",
  "└": "+",
  "┗": "+",
  "╚": "+",
  "╰": "+",
  "┘": "+",
  "┛": "+",
  "╝": "+",
  "╯": "+",
  "├": "+",
  "┣": "+",
  "╠": "+",
  "┤": "+",
  "┫": "+",
  "╣": "+",
  "┬": "+",
  "┳": "+",
  "╦": "+",
  "┴": "+",
  "┻": "+",
  "╩": "+",
  "┼": "+",
  "╋": "+",
  "╬": "+",
  "╱": "/",
  "╲": "\\",
  "╳": "X",
  "▼": "v",
  "▾": "v",
  "▽": "v",
  "▲": "^",
  "▴": "^",
  "△": "^",
  "◀": "<",
  "◂": "<",
  "◁": "<",
  "▶": ">",
  "▸": ">",
  "▷": ">",
  "→": ">",
  "⟶": ">",
  "⇒": ">",
  "➜": ">",
  "←": "<",
  "⟵": "<",
  "⇐": "<",
  "↓": "v",
  "⇓": "v",
  "↑": "^",
  "⇑": "^",
  "▪": "*",
  "▫": "*",
  "■": "#",
  "□": "*",
  "●": "*",
  "○": "o",
  "◆": "*",
  "◇": "*",
}

const BOX_DRAWING_PATTERN = new RegExp(`[${Object.keys(BOX_DRAWING).join("")}]`, "g")

/**
 * Normalizes ASCII diagrams inside code blocks.
 *
 * The documentation draws its architecture diagrams with Unicode box-drawing characters,
 * which look right in an editor and fall apart in a browser: no Google-subsetted webfont
 * ships the U+2500 block, so the browser substitutes those glyphs from whichever installed
 * font has them — typically a CJK face, where box-drawing is **full-width**. Every rule
 * then renders at twice the advance of the text around it and the diagram tears apart.
 *
 * Chasing that with font stacks is guesswork about what a visitor has installed. Mapping
 * each character to a single ASCII equivalent is not: ASCII is covered by every monospace
 * font at one width, so the diagrams line up everywhere, on every machine.
 *
 * Both fenced blocks and inline spans are covered — the docs use `├──` inline when
 * describing file trees, and a full-width glyph is just as wrong in a sentence as in a
 * diagram. Prose outside code is left alone, so arrows there keep their proper typography.
 */
function remarkAsciiDiagrams() {
  const normalize = (value: string): string =>
    value.replace(BOX_DRAWING_PATTERN, (character) => BOX_DRAWING[character] ?? character)

  return (tree: Root): void => {
    visit(tree, "code", (node) => {
      node.value = normalize(node.value)
    })
    visit(tree, "inlineCode", (node) => {
      node.value = normalize(node.value)
    })
  }
}

/**
 * Rewrites `*.md` links to their site routes, leaving external links untouched.
 *
 * The markdown files cross-reference each other by repository path so they stay readable
 * on GitHub; this is the single place that translation happens.
 */
function remarkDocLinks() {
  return (tree: Root): void => {
    visit(tree, "link", (node) => {
      const url = node.url
      if (url.startsWith("http") || url.startsWith("mailto:")) return
      if (!url.includes(".md")) return

      const resolved = resolveDocHref(url)
      if (resolved !== undefined) node.url = resolved
    })
  }
}
