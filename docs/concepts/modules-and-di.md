# Modules and Dependency Injection

LatticeJS replaces hidden process-global decorator registries with explicit, inspectable module graphs and five strictly checked dependency injection scopes.

**Package:** `latticejs-core` · **Spec:** [ADR-0005](../adr/0005-di-scopes-and-resolution.md)

---

## 1. Explicit Module Boundaries

Every provider belongs to a module declared via `@Module(...)` or `defineModule(...)`:

- Services in `providers` are **private** to their module by default.
- Only tokens enumerated in `exports` become visible to importing modules.
- Re-exporting requires explicit intent — importing Module A never silently leaks Module A's private internals into Module C.

```ts
import { Injectable, Module, Scope } from "latticejs-core"

@Injectable({ scope: Scope.SINGLETON })
export class PasswordHasher {
  hash(secret: string) {
    return `scrypt:${secret}`
  }
}

@Module({
  name: "security",
  providers: [PasswordHasher],
  exports: [PasswordHasher],
})
export class SecurityModule {}
```

---

## 2. Five DI Scopes and Widening Prevention

| Scope | Resolution Lifetime | Allowed Downstream Dependencies |
| --- | --- | --- |
| `Scope.SINGLETON` | Constructed once in topological order at boot; torn down in LIFO order | `SINGLETON`, `TRANSIENT` |
| `Scope.TRANSIENT` | Allocated fresh on every injection or `resolve()` call | Any scope matching caller context |
| `Scope.REQUEST` | Reused within one HTTP request / event execution via `AsyncLocalStorage` | `SINGLETON`, `TRANSIENT`, `REQUEST` |
| `Scope.SCOPED` | Bound to an explicit child `Container` / `ScopeState` frame | `SINGLETON`, `TRANSIENT`, `SCOPED` |
| `Scope.TENANT` | Isolated per active tenant resolved by `TenancyModule` | `SINGLETON`, `TRANSIENT`, `TENANT` |

At bootstrap, `isScopeCompatible(consumerScope, dependencyScope)` checks every dependency edge. If a `SINGLETON` tries to inject a `REQUEST` or `TENANT` service (captive dependency leak), startup aborts immediately and identifies both token IDs.

---

## 3. Explicit Dependencies Without `reflect-metadata`

Using Stage-3 TypeScript decorators (`experimentalDecorators: false`), classes declare injected constructors via `static deps = [...]` or functional `defineModule()` wiring:

```ts
@Injectable()
export class UserAuthService {
  static deps = [PasswordHasher]
  constructor(private readonly hasher: PasswordHasher) {}
}
```

This makes every dependency edge statically parseable by `analyzeProject()` with zero runtime reflection overhead.
