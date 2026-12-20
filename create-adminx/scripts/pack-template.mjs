// Builds create-adminx/template/ from the AdminX repository. npm runs this before
// `npm pack` and `npm publish` (prepack), so the package always ships the code in
// this checkout. template/ is generated: don't edit it by hand.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = path.dirname(PACKAGE_DIR);
const PACKAGE_FOLDER = path.basename(PACKAGE_DIR);
const TEMPLATE_DIR = path.join(PACKAGE_DIR, "template");
const REPO_URL = "https://github.com/Dilli-Raj-Timalsina/AdminX";

// Files about developing AdminX itself rather than an app built with it.
// Links to them from the docs are rewritten to point at GitHub.
const REPO_ONLY_FILES = new Set([
  "README.md", // replaced by project-README.md
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
  "ROADMAP.md",
  "SECURITY.md",
]);
const KEEP_FROM_GITHUB_DIR = new Set([".github/workflows/ci.yml"]);

function isIncluded(file) {
  if (file.startsWith(`${PACKAGE_FOLDER}/`)) return false;
  if (REPO_ONLY_FILES.has(file)) return false;
  if (file.startsWith(".github/")) return KEEP_FROM_GITHUB_DIR.has(file);
  return true;
}

function listRepoFiles() {
  // Tracked (or staged) files only, as they are in the working tree. Untracked files are left
  // out so stray build output, such as a packed .tgz in the repository root, never ships.
  const output = execFileSync("git", ["ls-files", "-z", "--cached"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const files = [...new Set(output.split("\0").filter(Boolean))];
  return files.filter(
    (file) => isIncluded(file) && fs.statSync(path.join(REPO_ROOT, file), { throwIfNoEntry: false })?.isFile(),
  );
}

const rootPackage = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const version = rootPackage.version;
const blobBase = `${REPO_URL}/blob/v${version}`;

fs.rmSync(TEMPLATE_DIR, { recursive: true, force: true });

const files = listRepoFiles();
for (const file of files) {
  // npm leaves .gitignore files out of packages, so ship them as _gitignore.
  const outName = path.basename(file) === ".gitignore" ? path.join(path.dirname(file), "_gitignore") : file;
  const destination = path.join(TEMPLATE_DIR, outName);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, file), destination);
  fs.chmodSync(destination, fs.statSync(path.join(REPO_ROOT, file)).mode);
}

// The project's own package.json: same scripts and tooling, none of AdminX's metadata.
const projectPackage = { ...rootPackage, name: "adminx-app", version: "0.1.0" };
for (const key of ["description", "keywords", "homepage", "bugs", "repository", "author", "license"]) {
  delete projectPackage[key];
}
fs.writeFileSync(path.join(TEMPLATE_DIR, "package.json"), `${JSON.stringify(projectPackage, null, 2)}\n`);

const readme = fs
  .readFileSync(path.join(PACKAGE_DIR, "project-README.md"), "utf8")
  .replaceAll("{{adminxVersion}}", version)
  .replaceAll("{{docsUrl}}", `${REPO_URL}/tree/v${version}/docs`);
fs.writeFileSync(path.join(TEMPLATE_DIR, "README.md"), readme);

// Point Markdown links at files the template leaves out to the same file on GitHub.
let rewritten = 0;
for (const file of files.filter((f) => f.endsWith(".md"))) {
  const full = path.join(TEMPLATE_DIR, file);
  const text = fs.readFileSync(full, "utf8");
  const next = text.replace(/\]\(([^)\s#]+)(#[^)\s]*)?\)/g, (match, target, hash = "") => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/")) return match;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
    if (!REPO_ONLY_FILES.has(resolved) || resolved === "README.md") return match;
    rewritten += 1;
    return `](${blobBase}/${resolved}${hash})`;
  });
  if (next !== text) fs.writeFileSync(full, next);
}

console.log(
  `create-adminx: packed ${files.length} files from AdminX v${version} into template/ (${rewritten} links rewritten)`,
);
