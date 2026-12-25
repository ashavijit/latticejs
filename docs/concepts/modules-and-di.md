# Modules and Dependency Injection

LatticeJS replaces process-global decorator registries with explicit module graphs and five strictly ordered DI scopes.

**Package:** `latticejs-core` · **Status:** Implemented and tested

---

## Module boundaries and visibility

Every provider lives inside a module declared via `@Module(...)` or `defineModule(...)`:

- Providers listed in `providers` are **private** to the owning module by default.
- Only tokens listed in `exports` become visible to modules that list this module in `imports`.
- Importing a module never pulls in transitive private bindings — visibility is strictly explicit (`CANON §4`).

```ts
import { Injectable, Module } from "latticejs-core"

@Injectable()
export class HashService {
  hash(input: string) {
    return `hash:${input}`
  }
}

@Module({
  name: "crypto",
  providers: [HashService],
  exports: [HashService],
})
export class CryptoModule {}
```

---

## Five DI scopes and widening guard

| Scope | Lifetime | Safe Dependencies |
| --- | --- | --- |
| `Scope.SINGLETON` | Created once per `Application`, disposed in LIFO order | `SINGLETON`, `TRANSIENT` |
| `Scope.TRANSIENT` | Fresh instance created per injection / resolution | Any scope compatible with caller |
| `Scope.REQUEST` | Bound to one HTTP/event `AsyncLocalStorage` request context | `SINGLETON`, `TRANSIENT`, `REQUEST` |
| `Scope.SCOPED` | Explicit custom child `Container` / `ScopeState` frame | `SINGLETON`, `TRANSIENT`, `SCOPED` |
| `Scope.TENANT` | Isolated per active tenant ID in `TenancyModule` | `SINGLETON`, `TRANSIENT`, `TENANT` |

During bootstrap validation, LatticeJS verifies `isScopeCompatible(consumerScope, dependencyScope)`. If a wider lifetime (e.g. `SINGLETON`) depends on a narrower lifetime (`REQUEST` or `TENANT`), bootstrap throws an explicit validation error naming both tokens before serving traffic.

---

## Authoring dependencies without reflect-metadata

Because LatticeJS targets Stage-3 standard decorators without `experimentalDecorators` or `emitDecoratorMetadata`, constructors declare dependencies explicitly with `static deps = [...]` or factory `defineModule()` hooks:

```ts
@Injectable()
export class AuthService {
  static deps = [HashService]
  constructor(private readonly hasher: HashService) {}
}
```
