// Copies the repository's markdown docs into Starlight's content directory, converting
// each file's leading H1 into the frontmatter Starlight requires. The repo docs stay the
// single source of truth; this directory is build output.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repoDocs = join(here, "..", "..", "docs")
const target = join(here, "..", "src", "content", "docs")

const SECTIONS = [
  { from: "packages", to: "packages" },
  { from: "guides", to: "guides" },
  { from: "adr", to: "adr" },
]

for (const section of SECTIONS) {
  const sourceDir = join(repoDocs, section.from)
  const outDir = join(target, section.to)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  for (const file of readdirSync(sourceDir).filter((name) => name.endsWith(".md"))) {
    const raw = readFileSync(join(sourceDir, file), "utf8")
    writeFileSync(join(outDir, file.toLowerCase()), withFrontmatter(raw, file))
  }
  console.log(`synced ${section.from}/`)
}

function withFrontmatter(markdown, filename) {
  const lines = markdown.split("\n")
  const h1Index = lines.findIndex((line) => line.startsWith("# "))
  const title =
    h1Index === -1 ? filename.replace(/\.md$/, "") : lines[h1Index].slice(2).trim()
  const body = h1Index === -1 ? lines : [...lines.slice(0, h1Index), ...lines.slice(h1Index + 1)]

  return `---\ntitle: "${title.replace(/"/g, '\\"')}"\n---\n${body.join("\n")}`
}
