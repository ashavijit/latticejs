import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { metadataKey, setMetadata } from "../metadata/registry.js"
import "../metadata/symbol.js"
import { Scope } from "./scope.js"
import { type Constructor, type InjectionToken, isInjectionToken } from "./token.js"

export interface InjectableOptions {
  /** Lifetime of the instance. Defaults to {@link Scope.Singleton}. */
  scope?: Scope
  /**
   * Positional constructor dependencies. Entry `i` is passed as constructor argument `i`.
   *
   * Required whenever the constructor takes arguments: standard decorators carry no
   * parameter type information, so dependencies are always declared explicitly.
   */
  deps?: readonly InjectionToken[]
  /** Overrides the class name used in graph output and error messages. */
  name?: string
}

export interface InjectableMetadata {
  readonly scope: Scope
  /** Present only when declared through decorator options; `static deps` is read at bootstrap. */
  readonly deps: readonly InjectionToken[] | undefined
  readonly name: string | undefined
}

const INJECTABLE = metadataKey<InjectableMetadata>("core.injectable")
const registry = new WeakMap<object, InjectableMetadata>()

interface WithStaticDeps {
  deps?: readonly InjectionToken[]
}

/**
 * Marks a class as resolvable by the container.
 *
 * @example
 * ```ts
 * @Injectable({ deps: [UserRepository], scope: Scope.Request })
 * class UserService {
 *   constructor(private readonly repo: UserRepository) {}
 * }
 * ```
 *
 * @example Declaring dependencies without decorator options
 * ```ts
 * @Injectable()
 * class UserService {
 *   static deps = [UserRepository]
 *   constructor(private readonly repo: UserRepository) {}
 * }
 * ```
 */
export function Injectable(
  options: InjectableOptions = {},
): (value: Constructor, context: ClassDecoratorContext) => void {
  return function decorate(value: Constructor, context: ClassDecoratorContext): void {
    const metadata: InjectableMetadata = {
      scope: options.scope ?? Scope.Singleton,
      deps: options.deps,
      name: options.name ?? undefined,
    }
    registry.set(value, metadata)
    setMetadata(context, INJECTABLE, metadata)
  }
}

/**
 * Reads the injectable metadata attached to a class, walking the prototype chain so a
 * subclass inherits its parent's declaration.
 */
export function readInjectable(target: object): InjectableMetadata | undefined {
  let current: object | null = target
  while (current !== null && current !== Function.prototype) {
    const found = registry.get(current)
    if (found !== undefined) return found
    current = Object.getPrototypeOf(current) as object | null
  }
  return undefined
}

/**
 * Resolves the constructor dependencies of a class from every supported declaration site.
 *
 * Called at bootstrap rather than at decoration time: under standard decorators the ordering
 * of static field initialisation relative to class decorators is not something to rely on, so
 * `static deps` is only ever read once the class is fully evaluated.
 *
 * @throws {LatticeError} When a class declares dependencies in more than one place, or
 * declares something that is not a valid injection token.
 */
export function readDeclaredDeps(
  target: Constructor,
  options: Pick<InjectableOptions, "deps"> = {},
): readonly InjectionToken[] {
  const staticDeps = (target as unknown as WithStaticDeps).deps
  const hasStatic = Array.isArray(staticDeps)
  const hasOption = options.deps !== undefined

  if (hasStatic && hasOption) {
    throw new LatticeError(
      LatticeErrorCode.INVALID_DEPENDENCY_DECLARATION,
      `${target.name} declares constructor dependencies twice.`,
      {
        location: target.name,
        fix: "Keep either `@Injectable({ deps: [...] })` or `static deps = [...]`, not both.",
      },
    )
  }

  const declared = hasOption ? options.deps : hasStatic ? staticDeps : []
  const deps = declared ?? []

  deps.forEach((dep, index) => {
    if (!isInjectionToken(dep)) {
      throw new LatticeError(
        LatticeErrorCode.INVALID_DEPENDENCY_DECLARATION,
        `${target.name} declares an invalid dependency at position ${index}.`,
        {
          location: target.name,
          fix: "Dependencies must be a class, a token() result, or a string key. A value of `undefined` here usually means a circular import between two modules.",
        },
      )
    }
  })

  return deps
}
