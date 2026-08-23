import { defineConfig } from "tsup"

export default defineConfig({
  entry: ["src/index.ts", "src/core.ts", "src/http.ts", "src/data.ts"],
  format: ["esm", "cjs"],
  target: "node20",
  dts: false,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: true,
})
