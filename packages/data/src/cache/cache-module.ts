import { defineModule, type ModuleDefinition, requireTenant, Scope } from "latticejs-core"
import { CACHE_ADAPTER, type CacheAdapter } from "./adapter.js"
import { CACHE, CacheManager, TENANT_CACHE } from "./cache-manager.js"
import { MemoryCacheAdapter, type MemoryCacheOptions } from "./memory-adapter.js"

export interface CacheModuleOptions {
  /** Where entries live. Defaults to an in-process LRU. */
  adapter?: CacheAdapter
  /** Options for the built-in adapter. Ignored when `adapter` is supplied. */
  memory?: MemoryCacheOptions
  /** Applied to every `set` that does not specify its own. */
  defaultTtlMs?: number
  /** Prefix applied to every key, for sharing one store between deployments. */
  prefix?: string
}

/**
 * Provides the application cache.
 *
 * Also binds {@link TENANT_CACHE}, a tenant-namespaced view. In a multi-tenant deployment
 * that is the one to inject: it makes a cross-tenant cache hit impossible rather than merely
 * unlikely, since the tenant id is part of every key by construction.
 *
 * The tenant view resolves the tenant from the ambient context rather than injecting the
 * `TENANT` token, so importing this module does not oblige an application to be multi-tenant.
 * Injecting `TENANT_CACHE` without `TenancyModule` fails where it is used, with a message
 * saying so, instead of failing every application at bootstrap.
 *
 * @example
 * ```ts
 * @Module({ imports: [CacheModule.forRoot({ defaultTtlMs: 60_000 })] })
 * class AppModule {}
 *
 * @Injectable({ deps: [TENANT_CACHE], scope: Scope.Request })
 * class UserService {
 *   constructor(private readonly cache: CacheManager) {}
 *
 *   find(id: string) {
 *     return this.cache.getOrSet(`user:${id}`, () => this.repo.findById(id), { ttlMs: 30_000 })
 *   }
 * }
 * ```
 */
export const CacheModule: {
  forRoot(options?: CacheModuleOptions): ModuleDefinition
} = {
  forRoot(options: CacheModuleOptions = {}): ModuleDefinition {
    const adapter = options.adapter ?? new MemoryCacheAdapter(options.memory ?? {})

    return defineModule({
      name: "cache",
      global: true,
      internal: true,
      providers: [
        { provide: CACHE_ADAPTER, useValue: adapter },
        {
          provide: CACHE,
          inject: [CACHE_ADAPTER],
          useFactory: (bound: CacheAdapter) =>
            new CacheManager(bound, {
              ...(options.prefix === undefined ? {} : { prefix: options.prefix }),
              ...(options.defaultTtlMs === undefined ? {} : { defaultTtlMs: options.defaultTtlMs }),
            }),
        },
        {
          provide: TENANT_CACHE,
          scope: Scope.Request,
          inject: [CACHE],
          useFactory: (cache: CacheManager) => cache.namespace(requireTenant().id),
        },
      ],
      exports: [CACHE_ADAPTER, CACHE, TENANT_CACHE],
    })
  },
}

/** Builds a cache backed by the in-process adapter, for tests. */
export function createTestCache(options: MemoryCacheOptions = {}): CacheManager {
  return new CacheManager(new MemoryCacheAdapter(options))
}
