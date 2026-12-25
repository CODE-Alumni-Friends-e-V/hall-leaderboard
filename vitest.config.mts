import { defineConfig } from "vitest/config";

/**
 * Unit and database-backed tests. Node environment; `@/` resolves through
 * tsconfig paths. Database tests use PGlite (see test/db.ts), so nothing
 * here needs DATABASE_URL or the network.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    globalSetup: ["./test/db-cluster.ts"],
    include: ["lib/**/*.test.ts", "db/**/*.test.ts", "app/**/*.test.ts", "test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["lib/**", "db/**"],
      exclude: ["**/*.test.ts", "db/migrations/**"],
      thresholds: { lines: 80, branches: 70, functions: 80 },
    },
  },
});
