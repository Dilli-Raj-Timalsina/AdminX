import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The folder of the running module: dist/ in the published package, src/ when running from source. */
const moduleDir = dirname(fileURLToPath(import.meta.url));

/**
 * The folder holding a set of static files that the build copies into dist/, such as dist/admin. When running from
 * source, `fallbacks` name where they are instead.
 */
export const findAssets = (name: string, fallbacks: Array<() => string>): string | undefined => {
  for (const candidate of [() => join(moduleDir, name), ...fallbacks]) {
    try {
      const dir = candidate();
      if (existsSync(dir)) return dir;
    } catch {
      // A fallback package that isn't installed.
    }
  }
  return undefined;
};

const require = createRequire(import.meta.url);

/** Swagger UI's scripts and styles. The build copies them from swagger-ui-dist into dist/docs-ui. */
export const swaggerUiDir = () =>
  findAssets("docs-ui", [() => dirname(require.resolve("swagger-ui-dist/package.json"))]);

/** The admin panel's build. In the repository, packages/admin-ui builds it. */
export const adminUiDir = () => findAssets("admin", [() => join(moduleDir, "../../admin-ui/dist")]);
