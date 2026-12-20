// Builds create-adminx/template/, the project that create-adminx copies, from project/ and the repository's
// docker-compose.yml. npm runs this before `npm pack` and `npm publish` (prepack). template/ is generated: edit
// project/ instead.
//
// The project depends on adminxjs at the version in packages/adminx/package.json, and its links point at the docs
// of that release, so each version of create-adminx creates a project for the matching AdminX release.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = path.dirname(PACKAGE_DIR);
const PROJECT_DIR = path.join(PACKAGE_DIR, "project");
const TEMPLATE_DIR = path.join(PACKAGE_DIR, "template");
const REPO_URL = "https://github.com/Dilli-Raj-Timalsina/AdminX";

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const adminxVersion = readJson(path.join(REPO_ROOT, "packages", "adminx", "package.json")).version;
const docsUrl = `${REPO_URL}/tree/v${adminxVersion}/docs`;

fs.rmSync(TEMPLATE_DIR, { recursive: true, force: true });
fs.cpSync(PROJECT_DIR, TEMPLATE_DIR, { recursive: true });
fs.copyFileSync(path.join(REPO_ROOT, "docker-compose.yml"), path.join(TEMPLATE_DIR, "docker-compose.yml"));

// npm leaves .gitignore files out of packages, so ship it as _gitignore. create-adminx renames it back.
fs.renameSync(path.join(TEMPLATE_DIR, ".gitignore"), path.join(TEMPLATE_DIR, "_gitignore"));

const projectPackage = readJson(path.join(TEMPLATE_DIR, "package.json"));
projectPackage.dependencies.adminxjs = `^${adminxVersion}`;
fs.writeFileSync(path.join(TEMPLATE_DIR, "package.json"), `${JSON.stringify(projectPackage, null, 2)}\n`);

// {{projectName}} and {{run}} are filled in when a project is created, once its name and package manager are known.
for (const file of ["README.md", "AGENTS.md"]) {
  const full = path.join(TEMPLATE_DIR, file);
  const text = fs.readFileSync(full, "utf8").replaceAll("{{adminxVersion}}", adminxVersion).replaceAll("{{docsUrl}}", docsUrl);
  fs.writeFileSync(full, text);
}

console.log(`create-adminx: packed the project template for adminxjs ${adminxVersion} into template/`);
