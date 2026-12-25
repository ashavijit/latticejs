import { Injectable, requireTenant, Scope, tenantProvider, token } from "@latticejs/core"
import { CACHE, type Cache, coerce, dto, integer, string, uuid } from "@latticejs/data"

export interface PricingStrategy {
  readonly tier: string
  quote(seats: number): { tier: string; seats: number; monthlyUsd: number }
}

export const PRICING_STRATEGY = token<PricingStrategy>("PricingStrategy")

@Injectable()
export class StandardPricing implements PricingStrategy {
  readonly tier = "standard"
  quote(seats: number) {
    return { tier: this.tier, seats, monthlyUsd: seats * 29 }
  }
}

@Injectable()
export class EnterprisePricing implements PricingStrategy {
  readonly tier = "enterprise"
  quote(seats: number) {
    return { tier: this.tier, seats, monthlyUsd: Math.round(seats * 19) }
  }
}

export const PricingProvider = tenantProvider({
  provide: PRICING_STRATEGY,
  byTenant: {
    acme: EnterprisePricing,
  },
  fallback: StandardPricing,
})

export const CreateProjectDto = dto(
  {
    name: string().min(2),
    seats: integer().min(1),
  },
  { name: "CreateProject" },
)

export const QuoteQueryDto = dto(
  {
    seats: coerce.number().min(1),
  },
  { name: "QuoteQuery" },
)

export interface ProjectRecord {
  readonly id: string
  readonly tenantId: string
  readonly name: string
  readonly seats: number
}

/**
 * Tenant-scoped workspace repository: each tenant gets its own isolated instance via
 * `Scope.Tenant` + tenant-namespaced cache entries.
 */
@Injectable({ scope: Scope.Tenant, deps: [CACHE, PRICING_STRATEGY] })
export class ProjectsService {
  readonly #projects: ProjectRecord[] = []
  readonly #cache: Cache
  readonly #pricing: PricingStrategy

  constructor(cache: Cache, pricing: PricingStrategy) {
    this.#cache = cache
    this.#pricing = pricing
  }

  async list(): Promise<readonly ProjectRecord[]> {
    const tenant = requireTenant()
    return this.#cache
      .namespace(tenant.id)
      .getOrSet("projects:list", async () => [...this.#projects], {
        ttl: "30s",
        tags: [`tenant:${tenant.id}`],
      })
  }

  async create(input: { name: string; seats: number }): Promise<ProjectRecord> {
    const tenant = requireTenant()
    const record: ProjectRecord = {
      id: crypto.randomUUID(),
      tenantId: tenant.id,
      name: input.name,
      seats: input.seats,
    }
    this.#projects.push(record)
    await this.#cache.invalidateTag(`tenant:${tenant.id}`)
    return record
  }

  quote(seats: number) {
    const tenant = requireTenant()
    return { tenantId: tenant.id, ...this.#pricing.quote(seats) }
  }
}

export const ProjectDto = dto(
  {
    id: uuid(),
    tenantId: string(),
    name: string(),
    seats: integer(),
  },
  { name: "Project" },
)

export const QuoteResponseDto = dto(
  {
    tenantId: string(),
    tier: string(),
    seats: integer(),
    monthlyUsd: integer(),
  },
  { name: "QuoteResponse" },
)
