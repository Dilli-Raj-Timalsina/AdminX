import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const entities = fileURLToPath(new URL("../adminx/src/entities/index.ts", import.meta.url));

/** The API that `pnpm dev` runs (the playground). */
const API = process.env.ADMINX_API_URL ?? "http://localhost:8080";

/**
 * In development, add the <base> that AdminX's server adds in production, so relative links resolve from any page,
 * such as /admin/books/list.
 */
const devBase = (): Plugin => ({
  name: "adminx-dev-base",
  apply: "serve",
  transformIndexHtml: (html) => html.replace("<head>", '<head>\n    <base href="/admin/" />'),
});

export default defineConfig(({ command }) => ({
  // The built files link to each other relatively, so AdminX can serve them under any path.
  base: command === "build" ? "./" : "/admin/",
  plugins: [react(), devBase()],
  resolve: {
    alias: [
      // The entity rules shared with the server, from source. Nothing in them depends on Node.js.
      { find: /^adminxjs\/entities$/, replacement: entities },
      { find: /^@\//, replacement: `${src}/` },
    ],
  },
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      "/admin/config.json": API,
      "/api": API,
      "/api-docs": API,
      "/mcp": API,
      "/health-check": API,
      "/llms.txt": API,
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
  },
}));
