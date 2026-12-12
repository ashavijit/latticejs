import { LatticeError, LatticeErrorCode } from "@latticejs/core"
import { commonPrefixLength, decodeParam, normalizePath, parsePattern } from "./path.js"

/** What a matched route carries back to the pipeline. */
export interface RouteRecord<T> {
  readonly pattern: string
  readonly method: string
  readonly paramNames: readonly string[]
  readonly value: T
}

/** Result of a successful match. */
export interface RouteMatch<T> {
  readonly record: RouteRecord<T>
  readonly params: Readonly<Record<string, string>>
}

type NodeKind = "static" | "param" | "wildcard"

class TreeNode<T> {
  prefix: string
  readonly kind: NodeKind
  readonly paramName: string
  staticChildren: Map<number, TreeNode<T>> | undefined
  paramChild: TreeNode<T> | undefined
  wildcardChild: TreeNode<T> | undefined
  records: Map<string, RouteRecord<T>> | undefined

  constructor(prefix: string, kind: NodeKind = "static", paramName = "") {
    this.prefix = prefix
    this.kind = kind
    this.paramName = paramName
  }

  child(code: number): TreeNode<T> | undefined {
    return this.staticChildren?.get(code)
  }

  addStatic(node: TreeNode<T>): void {
    this.staticChildren ??= new Map()
    this.staticChildren.set(node.prefix.charCodeAt(0), node)
  }
}

const SLASH = 47

/**
 * A radix tree over raw path strings.
 *
 * Static runs are stored with prefix compression, so a hundred routes under `/api/v1/` share
 * one node and one comparison rather than a hundred. Parameters and the trailing wildcard are
 * separate child links, tried only after static children fail — which is what makes
 * `/users/new` win over `/users/:id` without any ordering rules for the user to remember.
 *
 * Matching descends without allocating, and backtracks only when a static branch dead-ends;
 * a strictly greedy descent would wrongly miss `/users/:id/edit` for `/users/new/edit` when
 * `/users/new` is also registered.
 *
 * Paths are normalized before matching, so `/users` and `/users/` are the same route. A
 * consequence worth knowing: `/files/*path` needs a non-empty remainder, so it does not match
 * `/files` or `/files/`. Register `/files` separately if that should serve something.
 */
export class RadixTree<T> {
  readonly #root = new TreeNode<T>("")
  #size = 0

  /** Number of registered method/pattern pairs. */
  get size(): number {
    return this.#size
  }

  /**
   * Registers a handler.
   *
   * @throws {LatticeError} When the same method and pattern are registered twice, or when a
   * different pattern would be indistinguishable from an existing one.
   */
  add(method: string, pattern: string, value: T): RouteRecord<T> {
    const normalizedMethod = method.toUpperCase()
    const tokens = parsePattern(pattern)
    const paramNames: string[] = []
    let node = this.#root

    for (const openToken of tokens) {
      if (openToken.kind === "static") {
        node = this.#insertStatic(node, openToken.value)
        continue
      }

      if (openToken.kind === "param") {
        node.paramChild ??= new TreeNode<T>("", "param", openToken.name)
        node = node.paramChild
        paramNames.push(openToken.name)
        continue
      }

      node.wildcardChild ??= new TreeNode<T>("", "wildcard", openToken.name)
      node = node.wildcardChild
      paramNames.push(openToken.name)
    }

    node.records ??= new Map()
    const existing = node.records.get(normalizedMethod)

    if (existing !== undefined) {
      throw new LatticeError(
        LatticeErrorCode.ROUTE_CONFLICT,
        `${normalizedMethod} ${normalizePath(pattern)} conflicts with the already-registered ${existing.method} ${existing.pattern}.`,
        {
          location: `${normalizedMethod} ${pattern}`,
          fix:
            existing.pattern === normalizePath(pattern)
              ? "Two handlers claim the same route. Remove one, or give them different paths."
              : `The two patterns differ only in parameter names, so no request could tell them apart. Rename one path segment.`,
        },
      )
    }

    const record: RouteRecord<T> = {
      pattern: normalizePath(pattern),
      method: normalizedMethod,
      paramNames,
      value,
    }

    node.records.set(normalizedMethod, record)
    this.#size += 1
    return record
  }

  /**
   * Finds the handler for a method and path.
   *
   * Returns `undefined` when nothing matches. Use {@link RadixTree.allowedMethods} to tell a
   * 404 from a 405.
   */
  find(method: string, path: string): RouteMatch<T> | undefined {
    const normalizedMethod = method.toUpperCase()
    const normalizedPath = normalizePath(path)

    // Fast path for static routes: iterative descent with zero allocations.
    let staticNode: TreeNode<T> | undefined = this.#root
    let index = 0
    while (index < normalizedPath.length && staticNode !== undefined) {
      const next: TreeNode<T> | undefined = staticNode.child(normalizedPath.charCodeAt(index))
      if (next === undefined || !normalizedPath.startsWith(next.prefix, index)) {
        staticNode = undefined
        break
      }
      index += next.prefix.length
      staticNode = next
    }
    if (staticNode !== undefined) {
      const staticRecord = staticNode.records?.get(normalizedMethod)
      if (staticRecord !== undefined) {
        return { record: staticRecord, params: EMPTY_PARAMS }
      }
    }

    const captured: string[] = []
    const node = this.#walk(this.#root, normalizedPath, 0, captured, normalizedMethod)
    if (node === undefined) return undefined

    const record = node.records?.get(normalizedMethod)
    if (record === undefined) return undefined

    return { record, params: buildParams(record.paramNames, captured) }
  }

  /**
   * Methods registered for a path, regardless of which one was requested.
   *
   * An empty array means the path itself is unknown, which is a 404; a non-empty array that
   * excludes the requested method is a 405 and supplies the `Allow` header.
   */
  allowedMethods(path: string): readonly string[] {
    const methods = new Set<string>()
    this.#collectAllowed(this.#root, normalizePath(path), 0, methods)
    return methods.size === 0 ? [] : [...methods].sort()
  }

  /** Every registered route, ordered by pattern then method. */
  records(): readonly RouteRecord<T>[] {
    const out: RouteRecord<T>[] = []

    const visit = (node: TreeNode<T>): void => {
      if (node.records !== undefined) out.push(...node.records.values())
      if (node.staticChildren !== undefined) {
        for (const child of node.staticChildren.values()) visit(child)
      }
      if (node.paramChild !== undefined) visit(node.paramChild)
      if (node.wildcardChild !== undefined) visit(node.wildcardChild)
    }

    visit(this.#root)
    return out.sort(
      (a, b) => a.pattern.localeCompare(b.pattern) || a.method.localeCompare(b.method),
    )
  }

  #insertStatic(from: TreeNode<T>, text: string): TreeNode<T> {
    let node = from
    let rest = text

    while (rest.length > 0) {
      const child = node.child(rest.charCodeAt(0))

      if (child === undefined) {
        const created = new TreeNode<T>(rest)
        node.addStatic(created)
        return created
      }

      const shared = commonPrefixLength(child.prefix, rest)

      if (shared < child.prefix.length) {
        const tail = new TreeNode<T>(child.prefix.slice(shared))
        tail.staticChildren = child.staticChildren
        tail.paramChild = child.paramChild
        tail.wildcardChild = child.wildcardChild
        tail.records = child.records

        child.prefix = child.prefix.slice(0, shared)
        child.staticChildren = undefined
        child.paramChild = undefined
        child.wildcardChild = undefined
        child.records = undefined
        child.addStatic(tail)
      }

      node = child
      rest = rest.slice(shared)
    }

    return node
  }

  #walk(
    node: TreeNode<T>,
    path: string,
    index: number,
    captured: string[],
    method: string | undefined,
  ): TreeNode<T> | undefined {
    if (index === path.length) {
      if (accepts(node, method)) return node

      if (node.wildcardChild !== undefined && accepts(node.wildcardChild, method)) {
        captured.push("")
        return node.wildcardChild
      }

      return undefined
    }

    const staticChild = node.child(path.charCodeAt(index))
    if (staticChild !== undefined && path.startsWith(staticChild.prefix, index)) {
      const found = this.#walk(
        staticChild,
        path,
        index + staticChild.prefix.length,
        captured,
        method,
      )
      if (found !== undefined) return found
    }

    if (node.paramChild !== undefined) {
      let end = index
      while (end < path.length && path.charCodeAt(end) !== SLASH) end += 1

      if (end > index) {
        captured.push(decodeParam(path.slice(index, end)))
        const found = this.#walk(node.paramChild, path, end, captured, method)
        if (found !== undefined) return found
        captured.pop()
      }
    }

    if (node.wildcardChild !== undefined && accepts(node.wildcardChild, method)) {
      captured.push(decodeParam(path.slice(index)))
      return node.wildcardChild
    }

    return undefined
  }

  #collectAllowed(node: TreeNode<T>, path: string, index: number, methods: Set<string>): void {
    if (index === path.length) {
      if (node.records !== undefined) {
        for (const method of node.records.keys()) methods.add(method)
      }
      if (node.wildcardChild?.records !== undefined) {
        for (const method of node.wildcardChild.records.keys()) methods.add(method)
      }
      return
    }

    const staticChild = node.child(path.charCodeAt(index))
    if (staticChild !== undefined && path.startsWith(staticChild.prefix, index)) {
      this.#collectAllowed(staticChild, path, index + staticChild.prefix.length, methods)
    }

    if (node.paramChild !== undefined) {
      let end = index
      while (end < path.length && path.charCodeAt(end) !== SLASH) end += 1
      if (end > index) {
        this.#collectAllowed(node.paramChild, path, end, methods)
      }
    }

    if (node.wildcardChild?.records !== undefined) {
      for (const method of node.wildcardChild.records.keys()) methods.add(method)
    }
  }
}

function accepts<T>(node: TreeNode<T>, method: string | undefined): boolean {
  if (node.records === undefined || node.records.size === 0) return false
  return method === undefined || node.records.has(method)
}

const EMPTY_PARAMS: Readonly<Record<string, string>> = Object.freeze({})

function buildParams(
  names: readonly string[],
  values: readonly string[],
): Readonly<Record<string, string>> {
  if (names.length === 0) return EMPTY_PARAMS

  const params: Record<string, string> = {}
  for (let index = 0; index < names.length; index += 1) {
    params[names[index] as string] = values[index] ?? ""
  }
  return params
}
