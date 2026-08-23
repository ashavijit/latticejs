import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import {
  type CookieAttributes,
  type CookieParserOptions,
  cookies,
  serializeCookie,
} from "@latticejs/http"
import { describe, expect, it } from "vitest"

const indexPath = fileURLToPath(new URL("../src/index.ts", import.meta.url))
const index = readFileSync(indexPath, "utf8")

describe("public export surface", () => {
  it("re-exports every name explicitly", () => {
    expect(index).not.toMatch(/export \* from/)
  })

  it("exports no name twice", () => {
    const exported = [
      ...index.matchAll(/^\s*(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?,\s*$/gm),
    ]
      .map((match) => match[2] ?? match[1])
      .filter((name): name is string => name !== undefined)

    const seen = new Map<string, number>()
    for (const name of exported) seen.set(name, (seen.get(name) ?? 0) + 1)

    expect([...seen].filter(([, count]) => count > 1)).toEqual([])
  })
})

describe("cookie types are unambiguous", () => {
  it("separates outgoing attributes from parser configuration", () => {
    const attributes: CookieAttributes = { httpOnly: true, sameSite: "lax", maxAge: 60 }
    const parser: CookieParserOptions = { secrets: ["current", "previous"] }

    expect(serializeCookie("session", "abc", attributes)).toBe(
      "session=abc; Max-Age=60; Path=/; HttpOnly; SameSite=Lax",
    )
    expect(cookies(parser).name).toBe("cookies")
  })

  it("does not export the old ambiguous names", () => {
    expect(index).not.toMatch(/\bCookieOptions\b/)
    expect(index).not.toMatch(/\bCookieSerializeOptions\b/)
  })
})
