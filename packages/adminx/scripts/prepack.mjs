// Runs before `npm pack` and `npm publish`: refuses to pack an incomplete build, and adds the license and the README
// that npm shows.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const repository = join(root, "..", "..");
const required = [
  "dist/index.js",
  "dist/index.cjs",
  "dist/index.d.ts",
  "dist/entities.js",
  "dist/cli.js",
  "dist/admin/index.html",
  "dist/docs-ui/swagger-ui-bundle.js",
  "entity.schema.json",
];
const missing = required.filter((file) => !existsSync(join(root, file)));
if (missing.length) {
  console.error(`Build AdminX before packing it (pnpm build). Missing: ${missing.join(", ")}`);
  process.exit(1);
}

copyFileSync(join(repository, "LICENSE"), join(root, "LICENSE"));

// The repository's README, without the part about developing AdminX itself. Its links are relative to the
// repository, so on npm they point at GitHub instead.
const GITHUB = "https://github.com/Dilli-Raj-Timalsina/AdminX";
const RAW = "https://raw.githubusercontent.com/Dilli-Raj-Timalsina/AdminX/main";
const RELATIVE = String.raw`(?![a-z]+:|#)([^)"\s]+)`;
const readme = readFileSync(join(repository, "README.md"), "utf8")
  .replace(/<!-- not-on-npm -->[\s\S]*?<!-- \/not-on-npm -->\n+/g, "")
  // Images first, from raw.githubusercontent.com, then every other link, to the file's page on GitHub.
  .replace(new RegExp(String.raw`src="${RELATIVE}"`, "g"), `src="${RAW}/$1"`)
  .replace(new RegExp(String.raw`!\[([^\]]*)\]\(${RELATIVE}\)`, "g"), `![$1](${RAW}/$2)`)
  .replace(new RegExp(String.raw`\]\(${RELATIVE}\)`, "g"), `](${GITHUB}/blob/main/$1)`);
writeFileSync(join(root, "README.md"), readme);
