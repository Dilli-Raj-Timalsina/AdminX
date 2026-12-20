// Runs before `npm pack` and `npm publish`: refuses to pack an incomplete build, and adds the license.
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const required = [
  "dist/index.js",
  "dist/index.cjs",
  "dist/index.d.ts",
  "dist/entities.js",
  "dist/cli.js",
  "dist/admin/index.html",
  "dist/docs-ui/swagger-ui-bundle.js",
];
const missing = required.filter((file) => !existsSync(join(root, file)));
if (missing.length) {
  console.error(`Build AdminX before packing it (pnpm build). Missing: ${missing.join(", ")}`);
  process.exit(1);
}
copyFileSync(join(root, "..", "..", "LICENSE"), join(root, "LICENSE"));
