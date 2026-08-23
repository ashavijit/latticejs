import { defineConfig } from "tsup"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/dto/index.ts",
    "src/database/index.ts",
    "src/cache/index.ts",
    "src/config/index.ts",
  ],
  format: ["esm", "cjs"],
  target: "node20",
  dts: false,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: true,
})
