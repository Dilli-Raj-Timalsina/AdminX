import { defineConfig } from "adminxjs";

import { products } from "./entities/products.js";

/**
 * AdminX serves a REST API, API docs, an admin panel and MCP tools for these entities.
 * Every option: https://github.com/Dilli-Raj-Timalsina/AdminX/blob/main/docs/configuration.md
 */
export default defineConfig({
  entities: [products],

  // The Postgres database. Defaults to the DATABASE_URL environment variable.
  // database: process.env.DATABASE_URL,

  admin: { title: "Admin" },
  docs: { title: "API" },
});
