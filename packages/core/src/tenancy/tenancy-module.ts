import { currentContext, requireContext } from "../context/storage.js"
import type { Container } from "../di/container.js"
import { Scope } from "../di/scope.js"
import { type Token, token } from "../di/token.js"
import { LatticeErrorCode } from "../errors/error-codes.js"
import { LatticeError } from "../errors/lattice-error.js"
import { defineModule } from "../module/define-module.js"
import type { ModuleDefinition } from "../module/types.js"
import type { Logger } from "../observability/logger.js"
import { CONTAINER, LOGGER } from "../runtime/runtime-module.js"
import { isServable, TENANT, type Tenant } from "./tenant.js"
import { InMemoryTenantRegistry, TENANT_REGISTRY, type TenantRegistry } from "./tenant-registry.js"
import { TENANT_RESOLVER, type TenantResolver } from "./tenant-resolver.js"
import { TenantScopeManager, type TenantScopeManagerOptions } from "./tenant-scope-manager.js"

export interface TenancyOptions {
  /** Where tenants are looked up. A plain array becomes an in-memory registry. */
  registry: TenantRegistry | readonly Tenant[]
  /** How the tenant is identified on an incoming unit of work. */
  resolver: TenantResolver
  /** Bounds and eviction policy for per-tenant resources. */
  scopes?: TenantScopeManagerOptions
  /**
   * Rejects work that resolves to no tenant.
   *
   * Leave it on unless the deployment genuinely serves anonymous traffic — silently falling
   * back to a default tenant is how cross-tenant data leaks happen.
   */
  required?: boolean
  /** Tenant used when none is resolved and `required` is false. */
  defaultTenant?: Tenant
}

/** The resolved tenancy configuration, injectable for transports and health checks. */
export const TENANCY_OPTIONS: Token<Required<Pick<TenancyOptions, "required">> & TenancyOptions> =
  token<Required<Pick<TenancyOptions, "required">> & TenancyOptions>("TenancyOptions")

/**
 * Turns a single deployment into a multi-tenant one.
 *
 * Import it once in the root module. It contributes the registry, the resolver, the
 * per-tenant scope manager and a request-scoped {@link TENANT} provider; transports pick the
 * manager up automatically and open a tenant scope around every unit of work.
 *
 * @example
 * ```ts
 * @Module({
 *   imports: [
 *     TenancyModule.forRoot({
 *       resolver: compositeResolver([
 *         claimResolver("org_id"),
 *         headersResolver(["x-tenant-id", "x-org-id"]),
 *         subdomainResolver({ baseDomain: "app.example.com" }),
 *       ]),
 *       registry: [
 *         createTenant("acme", { metadata: { databaseUrl: process.env.ACME_DB } }),
 *         createTenant("globex", { metadata: { databaseUrl: process.env.GLOBEX_DB } }),
 *       ],
 *       scopes: { maxTenants: 250, idleTimeoutMs: 600_000 },
 *     }),
 *   ],
 * })
 * class AppModule {}
 * ```
 */
export const TenancyModule: {
  forRoot(options: TenancyOptions): ModuleDefinition
} = {
  forRoot(options: TenancyOptions): ModuleDefinition {
    const registry = Array.isArray(options.registry)
      ? new InMemoryTenantRegistry(options.registry)
      : (options.registry as TenantRegistry)

    const resolved = { ...options, required: options.required ?? true }

    return defineModule({
      name: "tenancy",
      global: true,
      internal: true,
      providers: [
        { provide: TENANCY_OPTIONS, useValue: resolved },
        { provide: TENANT_REGISTRY, useValue: registry },
        { provide: TENANT_RESOLVER, useValue: options.resolver },
        {
          provide: TenantScopeManager,
          inject: [CONTAINER, LOGGER],
          useFactory: (container: Container, logger: Logger) =>
            new TenantScopeManager(container, {
              ...options.scopes,
              logger: logger.child({ component: "tenancy" }),
            }),
        },
        {
          provide: TENANT,
          scope: Scope.Request,
          useFactory: () => requireTenant(),
        },
      ],
      exports: [TENANCY_OPTIONS, TENANT_REGISTRY, TENANT_RESOLVER, TenantScopeManager, TENANT],
    })
  },
}

/**
 * Returns the tenant of the unit of work in progress.
 *
 * @throws {LatticeError} When no tenant is bound, which means either the work started
 * outside a tenant-aware transport or resolution failed and was allowed through.
 */
export function requireTenant(): Tenant {
  const context = requireContext()
  const tenant = context.tenant as Tenant | undefined

  if (tenant === undefined) {
    throw new LatticeError(
      LatticeErrorCode.CONTEXT_UNAVAILABLE,
      "No tenant is bound to the current context.",
      {
        fix: "Import TenancyModule.forRoot() in your root module, and make sure the caller supplies whatever the configured resolver reads.",
      },
    )
  }

  return tenant
}

/** Returns the current tenant, or `undefined` outside tenant-aware work. */
export function currentTenant(): Tenant | undefined {
  return currentContext()?.tenant as Tenant | undefined
}

/**
 * Looks up and validates a tenant identifier.
 *
 * @throws {LatticeError} When the tenant is unknown or not currently servable.
 */
export async function loadTenant(registry: TenantRegistry, tenantId: string): Promise<Tenant> {
  const tenant = await registry.find(tenantId)

  if (tenant === undefined) {
    throw new LatticeError(LatticeErrorCode.NOT_FOUND, `Unknown tenant "${tenantId}".`, {
      fix: "Check the identifier the caller sent, and that the tenant exists in the registry.",
      details: { tenant: tenantId },
    })
  }

  if (!isServable(tenant)) {
    throw new LatticeError(
      LatticeErrorCode.NOT_FOUND,
      `Tenant "${tenantId}" is ${tenant.status}.`,
      {
        fix: "Reactivate the tenant, or handle the status explicitly in your transport.",
        details: { tenant: tenantId, status: tenant.status },
      },
    )
  }

  return tenant
}
