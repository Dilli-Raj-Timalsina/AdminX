import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { detectPackageManager, runScript, toComposeName, toPackageName } from "../index.js";

const CLI = fileURLToPath(new URL("../index.js", import.meta.url));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "create-adminx-"));
}

const ADMINX_VERSION = JSON.parse(
  fs.readFileSync(new URL("../../packages/adminx/package.json", import.meta.url), "utf8"),
).version;

function create(args, cwd, userAgent = "npm/11.0.0 node/v24.0.0 linux x64") {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", npm_config_user_agent: userAgent },
  });
}

test("folder names become valid package and compose names", () => {
  assert.equal(toPackageName("My App"), "my-app");
  assert.equal(toPackageName("shop.api"), "shop.api");
  assert.equal(toPackageName("__weird!!name__"), "weird-name__");
  assert.equal(toPackageName("..."), "adminx-app");
  assert.equal(toComposeName("shop.api"), "shop-api");
});

test("detects the package manager that ran it", () => {
  assert.equal(detectPackageManager("pnpm/10.4.1 npm/? node/v24.0.0 darwin arm64"), "pnpm");
  assert.equal(detectPackageManager("yarn/4.6.0 npm/? node/v22.12.0 linux x64"), "yarn");
  assert.equal(detectPackageManager("bun/1.2.0 npm/? node/v22.6.0 linux x64"), "bun");
  assert.equal(detectPackageManager("npm/11.0.0 node/v24.0.0 linux x64"), "npm");
  assert.equal(detectPackageManager(""), "npm");
  assert.equal(runScript("npm"), "npm run");
  assert.equal(runScript("bun"), "bun run");
  assert.equal(runScript("pnpm"), "pnpm");
  assert.equal(runScript("yarn"), "yarn");
});

test("creates a project that uses adminxjs", () => {
  const cwd = tempDir();
  const result = create(["My Shop", "--no-install", "--no-git"], cwd);
  assert.equal(result.status, 0, result.stderr);

  const dir = path.join(cwd, "My Shop");
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
  const exists = (file) => fs.existsSync(path.join(dir, file));

  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "my-shop");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.private, true);
  assert.equal(pkg.repository, undefined);
  assert.ok(pkg.scripts.dev);

  assert.equal(pkg.type, "module");
  assert.equal(pkg.dependencies.adminxjs, `^${ADMINX_VERSION}`);
  assert.ok(pkg.dependencies.express);
  assert.equal(pkg.scripts.dev, "adminx dev");

  for (const file of [
    ".gitignore",
    ".env",
    ".env.example",
    "adminx.config.ts",
    "entities/products.ts",
    "docker-compose.yml",
    "tsconfig.json",
    "README.md",
    "AGENTS.md",
    "CLAUDE.md",
  ]) {
    assert.ok(exists(file), file);
  }
  assert.ok(!exists("_gitignore"));
  assert.match(read(".gitignore"), /^\.env$/m);

  assert.equal(read(".env"), read(".env.example"));
  assert.match(read(".env"), /^DATABASE_URL="postgres:\/\/adminx:adminx@localhost:5433\/adminx"$/m);
  assert.match(read("docker-compose.yml"), /^name: my-shop$/m);
  assert.match(read("docker-compose.yml"), /5433/);
  assert.match(read("adminx.config.ts"), /from "\.\/entities\/products\.js"/);

  assert.match(read("README.md"), /^# my-shop\n/);
  for (const file of ["README.md", "AGENTS.md"]) {
    assert.doesNotMatch(read(file), /\{\{/, `${file} has a placeholder left`);
    assert.match(read(file), /`npm run dev`/);
    assert.match(read(file), new RegExp(`AdminX/tree/v${ADMINX_VERSION.replaceAll(".", "\\.")}/docs`));
  }
  assert.match(read("AGENTS.md"), /claude mcp add --transport http my-shop /);
  assert.match(result.stdout, /npm install/);
  assert.match(result.stdout, /npm run dev/);
});

test("uses the package manager that ran it in the next steps and the docs", () => {
  const cwd = tempDir();
  const result = create(["shop", "--no-install", "--no-git"], cwd, "pnpm/10.4.1 npm/? node/v24.0.0 darwin arm64");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pnpm install/);
  assert.match(result.stdout, /pnpm dev/);
  assert.match(fs.readFileSync(path.join(cwd, "shop", "README.md"), "utf8"), /`pnpm db:up`/);
});

test("refuses a folder that isn't empty", () => {
  const cwd = tempDir();
  fs.mkdirSync(path.join(cwd, "taken"));
  fs.writeFileSync(path.join(cwd, "taken", "notes.txt"), "keep me");
  const result = create(["taken", "--no-install", "--no-git"], cwd);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /isn't empty/);
  assert.deepEqual(fs.readdirSync(path.join(cwd, "taken")), ["notes.txt"]);
});

test("uses the default folder without a TTY", () => {
  const cwd = tempDir();
  const result = create(["--no-install", "--no-git"], cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(cwd, "my-adminx-app", "package.json")));
});

test("rejects unknown options", () => {
  const result = create(["app", "--typo"], tempDir());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--typo/);
});
