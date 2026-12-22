import { defineConfig } from "vitest/config";

// Integration tests run against a real Postgres (DATABASE_URL, default: the Compose database from `pnpm db:up`).
// `pnpm test` skips them: see vite.config.mts.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: ["src/**/*.integration.test.ts"],
    globals: true,
    restoreMocks: true,
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // One schema per test file, so files can run side by side.
  },
});
