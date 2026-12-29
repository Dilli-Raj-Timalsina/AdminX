import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { CONFIG_FILES } from "./load";
import { bold, cyan, dim, green, runCommand, yellow } from "./output";

const configTemplate = (entityImport: string) => `import { defineConfig } from "adminxjs";

import { products } from "${entityImport}";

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
`;

const entityTemplate = `import { defineEntity } from "adminxjs";

/**
 * A products table, with list, get, create, update and delete endpoints at /api/products.
 * Every option: https://github.com/Dilli-Raj-Timalsina/AdminX/blob/main/docs/entities.md
 */
export const products = defineEntity({
  key: "products",
  dbConfig: { timestamps: true }, // adds created_at and updated_at
  display: { description: "Things for sale" },
  fields: [
    // An "id" uuid primary key is added for you.
    {
      key: "name",
      dbConfig: { type: "varchar", unique: true },
      inputOptions: { required: true, placeholder: "Standing desk" },
      saveOptions: { trim: true },
    },
    {
      key: "description",
      dbConfig: { type: "text", nullable: true },
    },
    {
      key: "price",
      dbConfig: { type: "float" },
      saveOptions: { min: 0 },
    },
    {
      key: "category",
      dbConfig: { type: "varchar", indexed: true },
      inputOptions: {
        selectOptions: [
          { label: "Furniture", value: "furniture" },
          { label: "Lighting", value: "lighting" },
          { label: "Accessories", value: "accessories" },
        ],
      },
    },
    {
      key: "inStock",
      dbConfig: { type: "boolean" },
      inputOptions: { label: "In stock" },
    },
  ],
});
`;

const ENV_LINES = `
# AdminX: the Postgres database to serve (https://github.com/Dilli-Raj-Timalsina/AdminX)
DATABASE_URL="postgres://postgres:postgres@localhost:5432/postgres"
`;

type Written = { path: string; status: "created" | "kept" | "updated" };

const write = (cwd: string, path: string, content: string, force: boolean): Written => {
  const file = join(cwd, path);
  if (existsSync(file) && !force) return { path, status: "kept" };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return { path, status: "created" };
};

export const init = (cwd: string, { force = false, js = false }: { force?: boolean; js?: boolean }) => {
  const existing = CONFIG_FILES.find((file) => existsSync(join(cwd, file)));
  const configFile = existing && !force ? existing : js ? "adminx.config.mjs" : "adminx.config.ts";
  const entityFile = js ? "entities/products.mjs" : "entities/products.ts";
  // A ".js" specifier resolves to the .ts file under every TypeScript module setting, NodeNext included.
  const entityImport = js ? "./entities/products.mjs" : "./entities/products.js";

  const results: Written[] = [
    write(cwd, configFile, configTemplate(entityImport), force),
    write(cwd, entityFile, entityTemplate, force),
  ];

  const envFile = join(cwd, ".env");
  const env = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  if (/^\s*DATABASE_URL\s*=/m.test(env) || process.env.DATABASE_URL) {
    results.push({ path: ".env", status: "kept" });
  } else {
    appendFileSync(envFile, env ? ENV_LINES : ENV_LINES.trimStart());
    results.push({ path: ".env", status: env ? "updated" : "created" });
  }

  console.log(`\n${bold("AdminX")} is set up in ${relative(process.cwd(), cwd) || "this folder"}:\n`);
  for (const { path, status } of results) {
    const label = status === "kept" ? dim("kept   ") : green(`${status}`.padEnd(7));
    console.log(
      `  ${label} ${path}${status === "kept" && path !== ".env" ? dim(" (already there; --force replaces it)") : ""}`,
    );
  }

  const gitignore = join(cwd, ".gitignore");
  if (existsSync(gitignore) && !/^\/?\.env$/m.test(readFileSync(gitignore, "utf8"))) {
    console.log(`\n  ${yellow("!")} .env isn't in .gitignore. Add it, so the database password isn't committed.`);
  }

  const run = runCommand("adminx");
  console.log(`
Next:

  1. Point ${cyan("DATABASE_URL")} in .env at a Postgres database. No database yet? Start one with Docker:
     ${dim("docker run -d --name adminx-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17")}
  2. Run ${cyan(`${run} dev`)}, then open http://localhost:8080/admin

Does the database have tables already? ${cyan(`${run} pull`)} writes a definition for each.

Already have an Express app? Mount AdminX in it instead:

  ${dim(`import config from "./${configFile.replace(/\.ts$/, ".js")}";
  import { adminx } from "adminxjs";

  app.use(adminx(config));`)}
`);
};
