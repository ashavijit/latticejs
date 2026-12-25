import { Application } from "@latticejs/core"
import { AppModule } from "./app.module.js"

const app = await Application.create(AppModule, { name: "saas-api", pretty: true })

await app.listen(Number(process.env["PORT"] ?? 3001))
