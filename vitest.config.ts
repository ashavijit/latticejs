import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const source = (name: string): string =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      "@latticejs/core": source("core"),
      "@latticejs/http": source("http"),
      "@latticejs/data": source("data"),
      "@latticejs/cli": source("cli"),
      "@latticejs/events": source("events"),
      "@latticejs/devtools": source("devtools"),
      latticejs: source("latticejs"),
      "@latticejs/adapter-redis": fileURLToPath(
        new URL("./adapters/redis/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-postgres": fileURLToPath(
        new URL("./adapters/postgres/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-fastify": fileURLToPath(
        new URL("./adapters/fastify/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-nats": fileURLToPath(
        new URL("./adapters/nats/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-bun": fileURLToPath(
        new URL("./adapters/bun/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-express": fileURLToPath(
        new URL("./adapters/express/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-kafka": fileURLToPath(
        new URL("./adapters/kafka/src/index.ts", import.meta.url),
      ),
      "@latticejs/adapter-sqs": fileURLToPath(
        new URL("./adapters/sqs/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: [
      "packages/*/tests/**/*.test.ts",
      "packages/*/src/**/*.test.ts",
      "adapters/*/tests/**/*.test.ts",
      "examples/*/tests/**/*.test.ts",
    ],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "adapters/*/src/**/*.ts"],
      exclude: [
        "packages/*/src/**/index.ts",
        "packages/*/src/**/*.d.ts",
        "packages/cli/src/bin.ts",
        "packages/latticejs/src/**",
        "adapters/*/src/**/index.ts",
        "adapters/*/src/**/*.d.ts",
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
})
