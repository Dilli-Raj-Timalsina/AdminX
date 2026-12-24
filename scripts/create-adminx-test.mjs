#!/usr/bin/env node
// Creates a project the way `npm create adminx@latest` does, from packed tarballs of this checkout, and uses it:
// create-adminx copies the template, installs the dependencies and makes the first commit, then the project's own
// `npm run check` runs, and its server answers requests.
//
//   node scripts/create-adminx-test.mjs dist/adminxjs-<version>.tgz
//
// The project depends on adminxjs by version, as published ones do. This version isn't on npm yet, so npm gets it from
// a small registry here that serves the tarball, and sends every other request on to npm's.
//
// Needs DATABASE_URL to point at a Postgres database it may create a "products" table in.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const tarball = process.argv[2] && resolve(process.argv[2]);
const databaseUrl = process.env.DATABASE_URL;
if (!tarball || !existsSync(tarball)) throw new Error("Pass the path of a tarball from `pnpm pack:adminx`.");
if (!databaseUrl) throw new Error("Set DATABASE_URL to a Postgres database the test may use.");

const NPM_REGISTRY = "https://registry.npmjs.org";
const root = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "create-adminx-"));
const app = join(dir, "my-app");
const port = 19000 + Math.floor(Math.random() * 1000);
const base = `http://localhost:${port}`;

const check = (condition, message) => {
  if (!condition) throw new Error(`Failed: ${message}`);
  console.log(`  ok  ${message}`);
};

/** Serves the adminxjs tarball as the only version of the package. Everything else comes from npm. */
const startRegistry = async () => {
  const content = readFileSync(tarball);
  const tar = spawnSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" });
  if (tar.status !== 0) throw new Error(`Couldn't read ${tarball}:\n${tar.stderr}`);
  const manifest = JSON.parse(tar.stdout);
  const integrity = `sha512-${createHash("sha512").update(content).digest("base64")}`;
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (pathname === "/adminxjs.tgz") return res.end(content);
    if (pathname !== "/adminxjs") return res.writeHead(302, { location: `${NPM_REGISTRY}${req.url}` }).end();
    const dist = { tarball: `http://localhost:${server.address().port}/adminxjs.tgz`, integrity };
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        name: manifest.name,
        "dist-tags": { latest: manifest.version },
        versions: { [manifest.version]: { ...manifest, dist } },
      }),
    );
  });
  await new Promise((done) => server.listen(0, "localhost", done));
  return { server, version: manifest.version, url: `http://localhost:${server.address().port}/` };
};

let registry;
let child;
try {
  registry = await startRegistry();
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    npm_config_registry: registry.url,
    npm_config_cache: join(dir, "npm-cache"), // So an adminxjs of the same version from npm is never used.
    npm_config_audit: "false",
    npm_config_fund: "false",
    // For the first commit, on machines where git has no identity.
    GIT_AUTHOR_NAME: "create-adminx test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "create-adminx test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  /** Runs a command without blocking, since npm needs the registry above to answer. Resolves to its output. */
  const run = (command, args, cwd) =>
    new Promise((done, fail) => {
      console.log(`$ ${command} ${args.join(" ")}`);
      const running = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let output = "";
      running.stdout.on("data", (data) => {
        stdout += data;
        output += data;
      });
      running.stderr.on("data", (data) => {
        output += data;
      });
      running.on("error", fail);
      running.on("close", (code) =>
        code === 0 ? done(stdout) : fail(new Error(`${command} ${args.join(" ")} failed:\n${output}`)),
      );
    });

  // Packing runs create-adminx's prepack script, which builds the template.
  await run("npm", ["pack", "--pack-destination", dir], join(root, "create-adminx"));
  const { version } = JSON.parse(readFileSync(join(root, "create-adminx/package.json"), "utf8"));
  const scaffolder = join(dir, `create-adminx-${version}.tgz`);

  await run("npm", ["exec", "--yes", `--package=${scaffolder}`, "--", "create-adminx", "my-app"], dir);
  const installed = join(app, "node_modules/adminxjs");
  check(existsSync(installed), "create-adminx installs the dependencies");
  const lock = JSON.parse(readFileSync(join(app, "package-lock.json"), "utf8"));
  check(
    lock.packages["node_modules/adminxjs"].resolved.startsWith(registry.url),
    `the project gets adminxjs ${registry.version} from this checkout`,
  );
  const committed = (await run("git", ["ls-files"], app)).split("\n");
  check(committed.includes("adminx.config.ts") && committed.includes("package-lock.json"), "git has a first commit");
  check(!committed.some((file) => file === ".env" || file.startsWith("node_modules/")), "it leaves out .env and node_modules");
  check((await run("git", ["status", "--porcelain"], app)) === "", "nothing is left to commit");

  await run("npm", ["run", "check"], app);
  check(true, "the project's entities are valid, and its config type-checks");

  // The installed CLI, run by node itself, so that SIGTERM reaches the server. `npm start` runs the same command.
  const { scripts } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  check(scripts.start === "adminx start", "npm start runs adminx start");
  const cli = join(installed, JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).bin.adminx);
  child = spawn(process.execPath, [cli, "start", "--port", String(port)], { cwd: app, env, stdio: "inherit" });
  for (let attempt = 0; ; attempt++) {
    const health = await fetch(`${base}/health-check`).catch(() => undefined);
    if (health?.ok) break;
    if (child.exitCode !== null) throw new Error(`adminx start exited with code ${child.exitCode}`);
    if (attempt > 60) throw new Error("adminx start didn't answer within 30 seconds");
    await new Promise((done) => setTimeout(done, 500));
  }
  check(true, "/health-check says the database answers");

  const products = await fetch(`${base}/api/products`);
  check(products.ok && Array.isArray((await products.json()).responseObject.rows), "/api/products lists products");
  const admin = await fetch(`${base}/admin/products/list`);
  check(admin.ok && (await admin.text()).includes('<base href="/admin/"'), "the admin panel opens");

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
  check(
    ['"describe_entities"', '"products_list"', '"products_create"'].every((tool) => tools.includes(tool)),
    "/mcp lists the tools",
  );
  console.log(`\nA project created on Node ${process.versions.node} installs and works.`);
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timer);
  }
  registry?.server.closeAllConnections();
  registry?.server.close();
  rmSync(dir, { recursive: true, force: true });
}
