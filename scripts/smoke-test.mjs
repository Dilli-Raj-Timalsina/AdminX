#!/usr/bin/env node
// Installs a packed adminxjs tarball into a new, empty project and checks it the way a user would: `adminxjs init`,
// `adminx check`, an entity added through `adminx mcp`, the `generate` commands, `adminx migrate` and `pull`, then `adminx start` and
// a request to every part it serves.
//
//   node scripts/smoke-test.mjs dist/adminxjs-<version>.tgz
//
// Needs DATABASE_URL to point at a Postgres database it may create "products", "customers" and "suppliers" tables in.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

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

/** Calls tools of `adminx mcp`, one after the other. Each call gets the previous one's result. */
const useBuilder = async (cli, ...calls) => {
  const child = spawn(process.execPath, [cli, "mcp", "--yes"], { cwd: dir, env, stdio: ["pipe", "pipe", "inherit"] });
  const exited = new Promise((done) => child.once("exit", done));
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  send({
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1.0.0" } },
  });
  const results = [];
  for await (const line of createInterface({ input: child.stdout })) {
    const { id, result, error } = JSON.parse(line);
    if (error || result.isError) throw new Error(`adminx mcp failed: ${line}`);
    if (id === 0) send({ method: "notifications/initialized" });
    else results.push(result.structuredContent);
    const next = calls.shift();
    if (next) send({ id: id + 1, method: "tools/call", params: next(results.at(-1)) });
    else child.stdin.end();
  }
  check((await exited) === 0, "adminx mcp ends with its client");
  return results;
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

  const readme = readFileSync(join(dir, "node_modules/adminxjs/README.md"), "utf8");
  const relative = readme.match(/(?:\]\(|(?:src|href|srcset)=")(?![a-z]+:|#)[^)"\s]+/g);
  check(!relative && !readme.includes("not-on-npm"), `the README works on npm${relative ? `: ${relative.join(", ")}` : ""}`);

  // The installed CLI, run by node itself rather than through npx: on Linux, npx doesn't pass SIGTERM on to the
  // server, which then outlives this script and keeps it from exiting.
  const installed = join(dir, "node_modules", "adminxjs");
  const cli = join(installed, JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).bin.adminx);

  // A third entity, as an AI agent adds one.
  const suppliers = { key: "suppliers", fields: [{ key: "name", dbConfig: { type: "varchar" } }] };
  const [project, , applied] = await useBuilder(
    cli,
    () => ({ name: "describe_project", arguments: {} }),
    () => ({ name: "preview_entities", arguments: { entities: [suppliers] } }),
    ({ preview }) => ({ name: "apply_preview", arguments: { preview } }),
  );
  check(project.entities.map(({ key }) => key).join() === "products,customers", "adminx mcp describes the project");
  check(applied.written.join() === "entities/suppliers.json", "adminx mcp adds an entity");
  const written = JSON.parse(readFileSync(join(dir, "entities/suppliers.json"), "utf8"));
  check(written.$schema === $schema, "the file it writes names the JSON Schema");

  check(run("npx", ["adminx", "check"]).includes("3 entities are valid"), "adminx check accepts the entities");
  check(run("npx", ["adminx", "generate", "sql"]).includes('CREATE TABLE IF NOT EXISTS "products"'), "generate sql prints DDL");
  run("npx", ["adminx", "generate", "openapi"]);
  check(JSON.parse(readFileSync(join(dir, "openapi.json"), "utf8")).paths["/api/products"], "generate openapi writes the document");
  run("npx", ["adminx", "generate", "docs"]);
  check(existsSync(join(dir, "api-docs/index.html")) && existsSync(join(dir, "api-docs/README.md")), "generate docs writes the site");

  // Creates the tables, as a deployment does before it starts the server. Then one of the definitions changes.
  run("npx", ["adminx", "migrate", "--yes"]);
  const note = { key: "note", dbConfig: { type: "text", nullable: true } };
  writeFileSync(customers, JSON.stringify({ $schema, key: "customers", fields: [email, note] }));
  const addNote = 'ALTER TABLE "customers" ADD COLUMN "note" TEXT;';
  check(run("npx", ["adminx", "migrate", "--dry-run"]).includes(addNote), "migrate --dry-run prints what a changed definition needs");
  check(run("npx", ["adminx", "migrate", "--yes"]).includes("Made 1 change"), "migrate changes the table");
  check(run("npx", ["adminx", "migrate"]).includes("match the definitions"), "migrate has nothing left to do");
  const definition = JSON.parse(readFileSync(customers, "utf8"));
  rmSync(customers);
  run("npx", ["adminx", "pull", "customers"]);
  const pulled = JSON.parse(readFileSync(customers, "utf8"));
  check(pulled.$schema === $schema && pulled.fields.some(({ key }) => key === "note"), "pull writes the definition of a table");
  writeFileSync(customers, JSON.stringify(definition));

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
  const noted = await fetch(`${base}/api/customers`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"email":"ada@example.com","note":"new"}' });
  check((await noted.json()).responseObject.note === "new", "the column that migrate added is used");
  const list = await (await fetch(`${base}/api/products?search=${encodeURIComponent(name)}`)).json();
  check(list.responseObject.total === 1, "GET /api/products finds it");
  const filtered = await (await fetch(`${base}/api/products?price[gte]=10&category[in]=lighting,furniture`)).json();
  check(filtered.responseObject.total === 1, "list filters with operators work");
  const totals = await (await fetch(`${base}/api/products/aggregate?groupBy=category&sum=price`)).json();
  check(totals.responseObject.groups[0]?.sum?.price === 10, "GET /api/products/aggregate totals it");

  const exported = await (await fetch(`${base}/api/products/export?category=lighting`)).text();
  const imported = await fetch(`${base}/api/products/import?existing=update`, { method: "POST", headers: { "content-type": "text/csv" }, body: exported });
  check((await imported.json()).responseObject.updated === 1, "an exported CSV file can be imported again");

  const admin = await fetch(`${base}/admin/products/list`);
  check(admin.ok && (await admin.text()).includes('<base href="/admin/"'), "the admin panel serves deep links");
  const config = await (await fetch(`${base}/admin/config.json`)).json();
  check(config.entities.map((entity) => entity.dbConfig.tableName).join() === "products,customers,suppliers", "the admin panel gets the entities");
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
  const tools = await mcp.text();
  check(tools.includes('"products_create"') && tools.includes('"suppliers_create"'), "the MCP endpoint lists the entities' tools");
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
