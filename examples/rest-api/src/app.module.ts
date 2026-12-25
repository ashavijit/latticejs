import { Module } from "@latticejs/core"
import { CacheModule, DatabaseModule } from "@latticejs/data"
import { HttpModule } from "@latticejs/http"
import { UsersModule } from "./users/users.module.js"

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot(),
    CacheModule.forRoot(),
    HttpModule.forRoot({
      port: 3000,
      security: {},
      openapi: {
        path: "/openapi.json",
        info: { title: "LatticeJS REST API", version: "0.1.0" },
      },
    }),
    UsersModule,
  ],
})
export class AppModule {}
