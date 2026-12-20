// Runs after tsup: makes the CLI executable and copies the static files AdminX serves into dist/.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, "dist");
const require = createRequire(import.meta.url);

// The CLI needs a shebang to run as `adminx`.
const cli = join(dist, "cli.js");
const source = readFileSync(cli, "utf8");
if (!source.startsWith("#!")) writeFileSync(cli, `#!/usr/bin/env node\n${source}`);
chmodSync(cli, 0o755);

// The main entry's types use Node's http types. Reference them, so they load in projects whose tsconfig doesn't
// list "node" in `types` (TypeScript 6 and later default to none). The entities entry stays free of Node types.
for (const file of ["index.d.ts", "index.d.cts"]) {
  const path = join(dist, file);
  const types = readFileSync(path, "utf8");
  if (!types.startsWith("/// <reference")) writeFileSync(path, `/// <reference types="node" />\n${types}`);
}

// Swagger UI, for the API docs. Copied rather than depended on, so installs don't pull in swagger-ui-dist's
// telemetry postinstall script. Its license and notice go with it.
const swaggerUi = dirname(require.resolve("swagger-ui-dist/package.json"));
mkdirSync(join(dist, "docs-ui"), { recursive: true });
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "favicon-32x32.png", "LICENSE", "NOTICE"]) {
  if (existsSync(join(swaggerUi, file))) cpSync(join(swaggerUi, file), join(dist, "docs-ui", file));
}

// The admin panel, built by packages/admin-ui.
const adminUi = join(root, "..", "admin-ui", "dist");
if (!existsSync(join(adminUi, "index.html"))) {
  console.error("The admin panel isn't built. Run `pnpm --filter @adminx/admin-ui build` first, or `pnpm build`.");
  process.exit(1);
}
cpSync(adminUi, join(dist, "admin"), { recursive: true });

console.log("Copied the CLI shebang, Swagger UI and the admin panel into dist/");
