import { defineConfig, devices } from "@playwright/test";

import { port } from "./env";

const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "tests",
  globalTeardown: "./global-teardown.ts",
  // Every test makes its own rows, with names no other test uses, so tests can run side by side.
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.E2E_CHANNEL } }],
  // The built playground: the API, and the admin panel at /admin, as a project would serve them.
  webServer: {
    command: "node scripts/start-server.mjs",
    url: `http://localhost:${port}/health-check`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
