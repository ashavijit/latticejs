import { describe, expect, it } from "vitest"
import { normalizePath, parsePattern } from "../src/router/path.js"
import { RadixTree } from "../src/router/radix-tree.js"

const tree = (routes: readonly (readonly [string, string])[]): RadixTree<string> => {
  const built = new RadixTree<string>()
  for (const [method, pattern] of routes) built.add(method, pattern, `${method} ${pattern}`)
  return built
}

describe("path normalization", () => {
  it("guarantees a leading slash and drops a trailing one", () => {
    expect(normalizePath("users")).toBe("/users")
    expect(normalizePath("/users/")).toBe("/users")
    expect(normalizePath("/")).toBe("/")
    expect(normalizePath("")).toBe("/")
  })

  it("collapses repeated slashes and strips query and hash", () => {
    expect(normalizePath("//users///42//")).toBe("/users/42")
    expect(normalizePath("/users?page=2")).toBe("/users")
    expect(normalizePath("/users#top")).toBe("/users")
  })
})

describe("pattern parsing", () => {
  it("splits static runs, parameters and a trailing wildcard", () => {
    expect(parsePattern("/users/:id/posts/:postId")).toEqual([
      { kind: "static", value: "/users/" },
      { kind: "param", name: "id" },
      { kind: "static", value: "/posts/" },
      { kind: "param", name: "postId" },
    ])

    expect(parsePattern("/files/*path")).toEqual([
      { kind: "static", value: "/files/" },
      { kind: "wildcard", name: "path" },
    ])
  })

  it("rejects an unnamed parameter, a duplicate name and a non-trailing wildcard", () => {
    expect(() => parsePattern("/users/:")).toThrowError(/no parameter name/)
    expect(() => parsePattern("/a/:id/b/:id")).toThrowError(/twice/)
    expect(() => parsePattern("/files/*rest/more")).toThrowError(/path segments after its wildcard/)
  })
})

describe("matching", () => {
  it("prefers a static segment over a parameter", () => {
    const router = tree([
      ["GET", "/users/new"],
      ["GET", "/users/:id"],
    ])

    expect(router.find("GET", "/users/new")?.record.pattern).toBe("/users/new")
    expect(router.find("GET", "/users/42")?.record.pattern).toBe("/users/:id")
    expect(router.find("GET", "/users/42")?.params).toEqual({ id: "42" })
  })

  it("backtracks out of a dead-ended static branch", () => {
    const router = tree([
      ["GET", "/users/new"],
      ["GET", "/users/:id/edit"],
    ])

    const match = router.find("GET", "/users/new/edit")
    expect(match?.record.pattern).toBe("/users/:id/edit")
    expect(match?.params).toEqual({ id: "new" })
  })

  it("backtracks across several parameter levels", () => {
    const router = tree([
      ["GET", "/a/b/c/d"],
      ["GET", "/a/:x/c/e"],
      ["GET", "/a/:x/:y/f"],
    ])

    expect(router.find("GET", "/a/b/c/d")?.record.pattern).toBe("/a/b/c/d")
    expect(router.find("GET", "/a/b/c/e")?.record.pattern).toBe("/a/:x/c/e")
    expect(router.find("GET", "/a/b/z/f")?.record.pattern).toBe("/a/:x/:y/f")
    expect(router.find("GET", "/a/b/z/f")?.params).toEqual({ x: "b", y: "z" })
  })

  it("falls through to a route registered for the requested method", () => {
    const router = tree([
      ["GET", "/users/new"],
      ["POST", "/users/:id"],
    ])

    const match = router.find("POST", "/users/new")
    expect(match?.record.pattern).toBe("/users/:id")
    expect(match?.params).toEqual({ id: "new" })
  })

  it("captures multiple parameters in declaration order", () => {
    const router = tree([["GET", "/orgs/:org/repos/:repo/issues/:number"]])
    const match = router.find("GET", "/orgs/anthropic/repos/lattice/issues/7")

    expect(match?.params).toEqual({ org: "anthropic", repo: "lattice", number: "7" })
  })

  it("matches a wildcard to the rest of the path and requires a non-empty remainder", () => {
    const router = tree([
      ["GET", "/files/*path"],
      ["GET", "/files/readme.md"],
      ["GET", "/files"],
    ])

    expect(router.find("GET", "/files/a/b/c.txt")?.params).toEqual({ path: "a/b/c.txt" })
    expect(router.find("GET", "/files/deep/nested/dir/file.txt")?.params).toEqual({
      path: "deep/nested/dir/file.txt",
    })
    expect(router.find("GET", "/files/readme.md")?.record.pattern).toBe("/files/readme.md")
    expect(router.find("GET", "/files")?.record.pattern).toBe("/files")
    expect(router.find("GET", "/files/")?.record.pattern).toBe("/files")
  })

  it("never matches an empty parameter", () => {
    const router = tree([["GET", "/users/:id"]])

    expect(router.find("GET", "/users/")).toBeUndefined()
    expect(router.find("GET", "/users")).toBeUndefined()
  })

  it("decodes percent-encoded parameters and tolerates malformed escapes", () => {
    const router = tree([["GET", "/search/:term"]])

    expect(router.find("GET", "/search/hello%20world")?.params).toEqual({ term: "hello world" })
    expect(router.find("GET", "/search/100%")?.params).toEqual({ term: "100%" })
  })

  it("does not let a parameter swallow a slash", () => {
    const router = tree([["GET", "/users/:id"]])
    expect(router.find("GET", "/users/1/2")).toBeUndefined()
  })

  it("treats the root path as a route", () => {
    const router = tree([["GET", "/"]])
    expect(router.find("GET", "/")?.record.pattern).toBe("/")
    expect(router.find("GET", "")?.record.pattern).toBe("/")
  })

  it("is case sensitive on the path and insensitive on the method", () => {
    const router = tree([["GET", "/Users"]])

    expect(router.find("get", "/Users")).toBeDefined()
    expect(router.find("GET", "/users")).toBeUndefined()
  })
})

describe("method handling", () => {
  it("reports the allowed methods for a known path", () => {
    const router = tree([
      ["GET", "/users/:id"],
      ["DELETE", "/users/:id"],
    ])

    expect(router.allowedMethods("/users/42")).toEqual(["DELETE", "GET"])
    expect(router.allowedMethods("/unknown")).toEqual([])
  })
})

describe("registration", () => {
  it("rejects the same method and path twice", () => {
    const router = tree([["GET", "/users"]])
    expect(() => router.add("GET", "/users/", "duplicate")).toThrowError(/conflicts with/)
  })

  it("rejects two patterns no request could tell apart", () => {
    const router = tree([["GET", "/users/:id"]])
    expect(() => router.add("GET", "/users/:userId", "ambiguous")).toThrowError(
      /conflicts with the already-registered/,
    )
  })

  it("allows the same path under different methods", () => {
    const router = tree([
      ["GET", "/users"],
      ["POST", "/users"],
    ])

    expect(router.size).toBe(2)
  })

  it("shares a compressed prefix across many routes", () => {
    const router = new RadixTree<string>()
    for (let index = 0; index < 200; index += 1) {
      router.add("GET", `/api/v1/resource${index}`, `r${index}`)
    }

    expect(router.size).toBe(200)
    expect(router.find("GET", "/api/v1/resource199")?.record.value).toBe("r199")
    expect(router.find("GET", "/api/v1/resource200")).toBeUndefined()
  })

  it("splits an existing node when a shorter prefix is added later", () => {
    const router = new RadixTree<string>()
    router.add("GET", "/abcdef", "long")
    router.add("GET", "/abc", "short")
    router.add("GET", "/abcxyz", "sibling")

    expect(router.find("GET", "/abcdef")?.record.value).toBe("long")
    expect(router.find("GET", "/abc")?.record.value).toBe("short")
    expect(router.find("GET", "/abcxyz")?.record.value).toBe("sibling")
    expect(router.find("GET", "/ab")).toBeUndefined()
  })

  it("keeps handlers attached through a node split", () => {
    const router = new RadixTree<string>()
    router.add("GET", "/users/:id/posts", "posts")
    router.add("GET", "/users/:id", "user")
    router.add("POST", "/users", "create")

    expect(router.find("GET", "/users/1/posts")?.record.value).toBe("posts")
    expect(router.find("GET", "/users/1")?.record.value).toBe("user")
    expect(router.find("POST", "/users")?.record.value).toBe("create")
  })

  it("lists every registered route", () => {
    const router = tree([
      ["POST", "/users"],
      ["GET", "/users"],
      ["GET", "/users/:id"],
    ])

    expect(router.records().map((record) => `${record.method} ${record.pattern}`)).toEqual([
      "GET /users",
      "POST /users",
      "GET /users/:id",
    ])
  })
})
