import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = process.cwd()
const CHANGESET_DIR = join(ROOT, ".changeset")
const CHANGELOG_PATH = join(ROOT, "CHANGELOG.md")

const UNRELEASED_START = "<!-- changesets:unreleased:start -->"
const UNRELEASED_END = "<!-- changesets:unreleased:end -->"
const HEADER = `# Changelog

All notable changes to LatticeJS are documented in this file.

Per-package changelogs are managed by [Changesets](https://github.com/changesets/changesets) on each release PR.
The **Unreleased** section below is automatically synced from \`.changeset/*.md\` on every push to \`main\`.
`

const BUMP_ORDER = {
  major: 0,
  minor: 1,
  patch: 2,
}

const BUMP_LABEL = {
  major: "Major",
  minor: "Minor",
  patch: "Patch",
}

function parseChangeset(content, fileName) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(content)
  if (!match) return null

  const [, frontmatter = "", rawBody = ""] = match
  const packages = []
  let highestBump = "patch"

  for (const line of frontmatter.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const entry = /^["']?([^"':]+)["']?\s*:\s*(major|minor|patch)\s*$/.exec(trimmed)
    if (!entry) continue
    const pkg = entry[1].trim()
    const bump = entry[2]
    packages.push({ pkg, bump })
    if (BUMP_ORDER[bump] < BUMP_ORDER[highestBump]) highestBump = bump
  }

  if (packages.length === 0) return null

  const summary = rawBody
    .trim()
    .split(/\r?\n\s*\r?\n/)[0]
    .replace(/\s+/g, " ")
    .trim()

  return {
    fileName,
    packages,
    bump: highestBump,
    summary: summary || fileName.replace(/\.md$/, ""),
  }
}

function readPendingChangesets() {
  if (!existsSync(CHANGESET_DIR)) return []
  return readdirSync(CHANGESET_DIR)
    .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "readme.md")
    .sort()
    .map((name) => parseChangeset(readFileSync(join(CHANGESET_DIR, name), "utf8"), name))
    .filter((item) => item !== null)
}

function renderUnreleased(entries) {
  if (entries.length === 0) {
    return `${UNRELEASED_START}\n## Unreleased\n\n_No unreleased changes._\n${UNRELEASED_END}`
  }

  const grouped = { major: [], minor: [], patch: [] }
  for (const entry of entries) {
    grouped[entry.bump].push(entry)
  }

  const lines = [UNRELEASED_START, "## Unreleased", ""]
  for (const bump of ["major", "minor", "patch"]) {
    const items = grouped[bump]
    if (items.length === 0) continue
    lines.push(`### ${BUMP_LABEL[bump]}`)
    lines.push("")
    for (const item of items) {
      const pkgs = item.packages.map((p) => `\`${p.pkg}\``).join(", ")
      lines.push(`- ${item.summary} (${pkgs})`)
    }
    lines.push("")
  }
  lines.push(UNRELEASED_END)
  return lines.join("\n")
}

function main() {
  const entries = readPendingChangesets()
  const block = renderUnreleased(entries)

  if (!existsSync(CHANGELOG_PATH)) {
    writeFileSync(CHANGELOG_PATH, `${HEADER}\n${block}\n`, "utf8")
    return
  }

  const current = readFileSync(CHANGELOG_PATH, "utf8")
  const startIdx = current.indexOf(UNRELEASED_START)
  const endIdx = current.indexOf(UNRELEASED_END)

  let next
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = current.slice(0, startIdx)
    const after = current.slice(endIdx + UNRELEASED_END.length)
    next = `${before}${block}${after}`
  } else {
    next = `${HEADER}\n${block}\n\n${current.replace(/^#\s+Changelog\s*/i, "").trimStart()}`
  }

  if (next !== current) {
    writeFileSync(CHANGELOG_PATH, next, "utf8")
  }
}

main()
