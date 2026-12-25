import { defineLatticeConfig } from "@latticejs/cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  watch: ["src"],
})
