import { defineConfig } from "adminxjs";

import { products } from "./entities/products.js";

/**
 * AdminX serves a REST API, API docs, an admin panel and MCP tools for these entities.
 * Every option: https://github.com/Dilli-Raj-Timalsina/AdminX/blob/main/docs/configuration.md
 */
export default defineConfig({
  // "./entities" serves the JSON definitions in that folder. The ones in code, such as products, are imported.
  entities: [products, "./entities"],

  // The Postgres database. Defaults to the DATABASE_URL environment variable.
  // database: process.env.DATABASE_URL,

  admin: { title: "Admin" },
  docs: { title: "API" },
});
