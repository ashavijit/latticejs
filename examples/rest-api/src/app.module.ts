import { Injectable, Module } from "@latticejs/core"
import { dto, email, string, uuid } from "@latticejs/data"
import { Contract, type ContractContext, Controller, Get, HttpModule, Post } from "@latticejs/http"

export const CreateUser = dto({ name: string().min(2), email: email() }, { name: "CreateUser" })
export const User = dto({ id: uuid(), name: string() }, { name: "User" })

@Injectable()
export class UserService {
  findAll() {
    return [{ id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: "Avijit" }]
  }
}

@Controller("/users")
export class UserController {
  static deps = [UserService]

  constructor(private readonly users: UserService) {}

  @Get()
  findAll() {
    return this.users.findAll()
  }

  @Post()
  @Contract({ body: CreateUser, response: User })
  create(ctx: ContractContext<{ body: typeof CreateUser }>) {
    return { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: ctx.request.body.name }
  }
}

@Module({ name: "users", controllers: [UserController], providers: [UserService] })
export class UserModule {}

@Module({ name: "app", imports: [HttpModule.forRoot({ port: 3000 }), UserModule] })
export class AppModule {}
