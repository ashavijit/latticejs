import { postgres } from "@latticejs/adapter-postgres"
import { RedisCacheAdapter } from "@latticejs/adapter-redis"
import { createTenant, headerResolver, Module, TenancyModule } from "@latticejs/core"
import { CacheModule, DatabaseModule } from "@latticejs/data"
import { HttpModule } from "@latticejs/http"
import { ProjectsController } from "./projects.controller.js"
import {
  EnterprisePricing,
  PRICING_STRATEGY,
  PricingProvider,
  ProjectsService,
  StandardPricing,
} from "./projects.service.js"

const pgUrl = process.env["PG_URL"]
const redisUrl = process.env["REDIS_URL"]

@Module({
  name: "projects",
  providers: [StandardPricing, EnterprisePricing, PricingProvider, ProjectsService],
  controllers: [ProjectsController],
  exports: [PRICING_STRATEGY, ProjectsService],
})
export class ProjectsModule {}

@Module({
  name: "app",
  imports: [
    TenancyModule.forRoot({
      resolver: headerResolver("x-tenant-id"),
      registry: [
        createTenant("acme", { tier: "enterprise" }),
        createTenant("globex", { tier: "starter" }),
      ],
      required: true,
    }),
    DatabaseModule.forRoot(pgUrl === undefined ? {} : { adapter: postgres({ url: pgUrl }) }),
    CacheModule.forRoot(
      redisUrl === undefined ? {} : { adapter: new RedisCacheAdapter({ url: redisUrl }) },
    ),
    HttpModule.forRoot({
      port: 3001,
      openapi: {
        path: "/openapi.json",
        info: { title: "LatticeJS Multi-Tenant SaaS", version: "0.1.0" },
      },
    }),
    ProjectsModule,
  ],
})
export class AppModule {}
