import {
  Contract,
  type ContractContext,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFound,
  Patch,
  Post,
} from "@latticejs/http"
import { CreateUser, ListUsersQuery, UpdateUser, User, UserParams } from "./users.dto.js"
import { UsersService } from "./users.service.js"

@Controller("/users")
export class UsersController {
  static deps = [UsersService]

  constructor(private readonly users: UsersService) {}

  @Get()
  @Contract({ query: ListUsersQuery })
  list(ctx: ContractContext<{ query: typeof ListUsersQuery }>) {
    return this.users.list(ctx.request.query.limit, ctx.request.query.offset)
  }

  @Get("/:id")
  @Contract({ params: UserParams, response: User })
  async findOne(ctx: ContractContext<{ params: typeof UserParams }>) {
    const found = await this.users.findById(ctx.request.params.id)
    if (found === undefined) throw new NotFound("User not found")
    return found
  }

  @Post()
  @Contract({ body: CreateUser, response: User })
  create(ctx: ContractContext<{ body: typeof CreateUser }>) {
    return this.users.create(ctx.request.body)
  }

  @Patch("/:id")
  @Contract({ params: UserParams, body: UpdateUser, response: User })
  async update(ctx: ContractContext<{ params: typeof UserParams; body: typeof UpdateUser }>) {
    const updated = await this.users.update(ctx.request.params.id, ctx.request.body)
    if (updated === undefined) throw new NotFound("User not found")
    return updated
  }

  @Delete("/:id")
  @HttpCode(204)
  @Contract({ params: UserParams })
  async remove(ctx: ContractContext<{ params: typeof UserParams }>) {
    const deleted = await this.users.remove(ctx.request.params.id)
    if (!deleted) throw new NotFound("User not found")
    return null
  }
}
