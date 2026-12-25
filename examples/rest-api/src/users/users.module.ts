import { Module } from "@latticejs/core"
import { UsersController } from "./users.controller.js"
import { UsersService } from "./users.service.js"

@Module({
  name: "users",
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
