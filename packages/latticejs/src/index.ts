/**
 * The whole runtime from one import.
 *
 * A name collision between the underlying packages would make TypeScript silently drop the
 * ambiguous re-export from this barrel — so the meta-package's test suite asserts the three
 * export surfaces are disjoint, and a collision fails CI instead of vanishing an API.
 */
export * from "@latticejs/core"
export * from "@latticejs/data"
export * from "@latticejs/http"
