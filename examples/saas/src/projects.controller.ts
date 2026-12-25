import { Scope } from "@latticejs/core"
import { array } from "@latticejs/data"
import { Contract, type ContractContext, Controller, Get, Post } from "@latticejs/http"
import {
  CreateProjectDto,
  ProjectDto,
  ProjectsService,
  QuoteQueryDto,
  QuoteResponseDto,
} from "./projects.service.js"

@Controller("/projects", { scope: Scope.Request })
export class ProjectsController {
  static deps = [ProjectsService]

  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @Contract({ response: array(ProjectDto) })
  list() {
    return this.projects.list()
  }

  @Post()
  @Contract({ body: CreateProjectDto, response: ProjectDto })
  create(ctx: ContractContext<{ body: typeof CreateProjectDto }>) {
    return this.projects.create(ctx.request.body)
  }

  @Get("/quote")
  @Contract({ query: QuoteQueryDto, response: QuoteResponseDto })
  quote(ctx: ContractContext<{ query: typeof QuoteQueryDto }>) {
    return this.projects.quote(ctx.request.query.seats)
  }
}
