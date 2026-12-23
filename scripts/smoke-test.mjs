#!/usr/bin/env node
// Installs a packed adminxjs tarball into a new, empty project and checks it the way a user would: `adminxjs init`,
// `adminx check`, the `generate` commands, then `adminx start` and a request to every part it serves.
//
//   node scripts/smoke-test.mjs dist/adminxjs-<version>.tgz
//
// Needs DATABASE_URL to point at a Postgres database it may create "products" and "customers" tables in.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const tarball = process.argv[2] && resolve(process.argv[2]);
const databaseUrl = process.env.DATABASE_URL;
if (!tarball || !existsSync(tarball)) throw new Error("Pass the path of a tarball from `pnpm pack:adminx`.");
if (!databaseUrl) throw new Error("Set DATABASE_URL to a Postgres database the test may use.");

const dir = mkdtempSync(join(tmpdir(), "adminx-smoke-"));
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://localhost:${port}`;
const env = { ...process.env, DATABASE_URL: databaseUrl, npm_config_user_agent: "npm" };

const run = (command, args) => {
  console.log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: dir, env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
};
const check = (condition, message) => {
  if (!condition) throw new Error(message);
  console.log(`  ok  ${message}`);
};

let server;
try {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", tarball, "express"]);
  run("npx", ["adminxjs", "init"]);
  check(existsSync(join(dir, "adminx.config.ts")) && existsSync(join(dir, "entities/products.ts")), "init wrote the config and an entity");
  // The test's database, rather than the one init suggests.
  writeFileSync(join(dir, ".env"), "");

  // A second entity, in JSON: the config that init wrote lists the folder, so the file is all it takes.
  const customers = join(dir, "entities/customers.json");
  const $schema = "../node_modules/adminxjs/entity.schema.json";
  const email = { key: "email", dbConfig: { type: "varchar" }, saveOptions: { format: "email" } };
  writeFileSync(customers, JSON.stringify({ $schema, key: "customers", fields: [email] }));
  check(JSON.parse(readFileSync(resolve(dirname(customers), $schema), "utf8")).properties.fields, "the package has the entities' JSON Schema");

  check(run("npx", ["adminx", "check"]).includes("2 entities are valid"), "adminx check accepts the entities");
  check(run("npx", ["adminx", "generate", "sql"]).includes('CREATE TABLE IF NOT EXISTS "products"'), "generate sql prints DDL");
  run("npx", ["adminx", "generate", "openapi"]);
  check(JSON.parse(readFileSync(join(dir, "openapi.json"), "utf8")).paths["/api/products"], "generate openapi writes the document");
  run("npx", ["adminx", "generate", "docs"]);
  check(existsSync(join(dir, "api-docs/index.html")) && existsSync(join(dir, "api-docs/README.md")), "generate docs writes the site");

  // The installed CLI, run by node itself rather than through npx: on Linux, npx doesn't pass SIGTERM on to the
  // server, which then outlives this script and keeps it from exiting.
  const installed = join(dir, "node_modules", "adminxjs");
  const cli = join(installed, JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).bin.adminx);
  server = spawn(process.execPath, [cli, "start", "--port", String(port)], {
    cwd: dir,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  server.stdout.pipe(process.stdout);
  for (let attempt = 0; ; attempt++) {
    const health = await fetch(`${base}/health-check`).catch(() => undefined);
    if (health?.ok) break;
    if (attempt > 60) throw new Error("adminx start didn't answer within 30 seconds");
    await new Promise((done) => setTimeout(done, 500));
  }

  const name = `Smoke test ${Date.now()}`;
  const created = await fetch(`${base}/api/products`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, price: 10, category: "lighting", in_stock: true }),
  });
  check(created.status === 201, "POST /api/products creates a record");
  const invalid = await fetch(`${base}/api/products`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check(invalid.status === 400, "an invalid POST gets a 400");
  const notAnEmail = await fetch(`${base}/api/customers`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"email":"ada"}' });
  check(notAnEmail.status === 400 && (await notAnEmail.text()).includes("must be an email address"), "the JSON entity's rules apply");
  const list = await (await fetch(`${base}/api/products?search=${encodeURIComponent(name)}`)).json();
  check(list.responseObject.total === 1, "GET /api/products finds it");
  const filtered = await (await fetch(`${base}/api/products?price[gte]=10&category[in]=lighting,furniture`)).json();
  check(filtered.responseObject.total === 1, "list filters with operators work");
  const totals = await (await fetch(`${base}/api/products/aggregate?groupBy=category&sum=price`)).json();
  check(totals.responseObject.groups[0]?.sum?.price === 10, "GET /api/products/aggregate totals it");

  const admin = await fetch(`${base}/admin/products/list`);
  check(admin.ok && (await admin.text()).includes('<base href="/admin/"'), "the admin panel serves deep links");
  const config = await (await fetch(`${base}/admin/config.json`)).json();
  check(config.entities.map((entity) => entity.dbConfig.tableName).join() === "products,customers", "the admin panel gets the entities");
  const docs = await fetch(`${base}/api-docs/swagger-ui-bundle.js`);
  check(docs.ok, "the API docs serve Swagger UI");
  const llms = await fetch(`${base}/llms.txt`);
  check(llms.ok && (await llms.text()).includes("/api/products"), "/llms.txt describes the API");

  const mcp = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check((await mcp.text()).includes('"products_create"'), "the MCP endpoint lists the entity's tools");
  console.log("\nThe package works when installed.");
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((done) => server.once("exit", done));
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timer);
  }
  rmSync(dir, { recursive: true, force: true });
}
