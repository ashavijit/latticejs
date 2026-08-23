import * as core from "@latticejs/core"
import * as data from "@latticejs/data"
import * as http from "@latticejs/http"
import { Application, Controller, dto, string } from "latticejs"
import { describe, expect, it } from "vitest"

describe("latticejs meta-package", () => {
  it("has no name collisions between the packages it re-exports", () => {
    const surfaces: [string, string[]][] = [
      ["core", Object.keys(core)],
      ["data", Object.keys(data)],
      ["http", Object.keys(http)],
    ]

    const collisions: string[] = []
    for (let a = 0; a < surfaces.length; a += 1) {
      for (let b = a + 1; b < surfaces.length; b += 1) {
        const [nameA, keysA] = surfaces[a] as [string, string[]]
        const [nameB, keysB] = surfaces[b] as [string, string[]]
        const setB = new Set(keysB)
        for (const key of keysA) {
          if (setB.has(key)) collisions.push(`${key} (${nameA} ∧ ${nameB})`)
        }
      }
    }

    expect(collisions).toEqual([])
  })

  it("re-exports the headline API from one import", () => {
    expect(Application).toBe(core.Application)
    expect(Controller).toBe(http.Controller)
    expect(dto).toBe(data.dto)
    expect(string).toBe(data.string)
  })
})
