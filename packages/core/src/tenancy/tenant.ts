import { type Token, token } from "../di/token.js"

/** Whether a tenant may currently be served. */
export type TenantStatus = "active" | "suspended" | "provisioning" | "archived"

/**
 * One customer of a multi-tenant deployment.
 *
 * `metadata` is where per-tenant infrastructure lives — connection strings, feature flags,
 * region, plan — and is what tenant-scoped providers read when they build isolated resources.
 */
export interface Tenant {
  readonly id: string
  readonly name: string
  readonly status: TenantStatus
  readonly metadata: Readonly<Record<string, unknown>>
}

/** Resolves to the tenant of the unit of work in progress. Request-scoped. */
export const TENANT: Token<Tenant> = token<Tenant>("Tenant")

/** Creates a tenant with sensible defaults for the optional fields. */
export function createTenant(id: string, overrides: Partial<Omit<Tenant, "id">> = {}): Tenant {
  return Object.freeze({
    id,
    name: overrides.name ?? id,
    status: overrides.status ?? "active",
    metadata: Object.freeze({ ...overrides.metadata }),
  })
}

/** Reports whether a tenant is allowed to be served right now. */
export function isServable(tenant: Tenant): boolean {
  return tenant.status === "active"
}
