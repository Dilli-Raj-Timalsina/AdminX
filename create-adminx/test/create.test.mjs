import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { toComposeName, toPackageName } from "../index.js";

const CLI = fileURLToPath(new URL("../index.js", import.meta.url));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "create-adminx-"));
}

function create(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
}

test("folder names become valid package and compose names", () => {
  assert.equal(toPackageName("My App"), "my-app");
  assert.equal(toPackageName("shop.api"), "shop.api");
  assert.equal(toPackageName("__weird!!name__"), "weird-name__");
  assert.equal(toPackageName("..."), "adminx-app");
  assert.equal(toComposeName("shop.api"), "shop-api");
});

test("creates a project from the template", () => {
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

  for (const file of [".gitignore", "backend/.gitignore", "frontend/.gitignore"]) assert.ok(exists(file), file);
  for (const file of ["_gitignore", "backend/_gitignore"]) assert.ok(!exists(file), file);
  for (const file of ["CONTRIBUTING.md", "CHANGELOG.md", "create-adminx", ".github/dependabot.yml"]) {
    assert.ok(!exists(file), `${file} should be left out`);
  }
  for (const file of [
    "entities/index.ts",
    "backend/src/index.ts",
    "frontend/app/admin/page.tsx",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".nvmrc",
    ".husky/pre-commit",
    ".claude/skills/add-entity/SKILL.md",
    ".github/workflows/ci.yml",
    "docs/entities.md",
    "frontend/.env",
  ]) {
    assert.ok(exists(file), file);
  }

  assert.equal(read("backend/.env"), read("backend/.env.example"));
  assert.match(read("README.md"), /^# my-shop\n/);
  assert.doesNotMatch(read("README.md"), /\{\{/);
  assert.match(read("docker-compose.yml"), /^name: my-shop$/m);
  assert.match(
    read("AGENTS.md"),
    /\(https:\/\/github\.com\/Dilli-Raj-Timalsina\/AdminX\/blob\/v[^/]+\/CONTRIBUTING\.md\)/,
  );
  assert.match(result.stdout, /pnpm install/);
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
