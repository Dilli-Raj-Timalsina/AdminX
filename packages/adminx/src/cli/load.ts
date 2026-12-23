import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

import type { AdminxConfig } from "@/config";
import { CliError, runCommand } from "./output";

export const CONFIG_FILES = [
  "adminx.config.ts",
  "adminx.config.mts",
  "adminx.config.cts",
  "adminx.config.js",
  "adminx.config.mjs",
  "adminx.config.cjs",
];

/** Load environment variables from a .env file, if there is one. Variables already set win. */
export const loadEnv = (cwd: string, envFile?: string) => {
  const path = resolve(cwd, envFile ?? ".env");
  if (!existsSync(path)) {
    if (envFile) throw new CliError(`No env file at ${path}`);
    return undefined;
  }
  process.loadEnvFile(path);
  return path;
};

export const findConfig = (cwd: string, explicit?: string): string | undefined => {
  if (explicit) {
    const path = resolve(cwd, explicit);
    if (!existsSync(path)) throw new CliError(`No config file at ${path}`);
    return path;
  }
  return CONFIG_FILES.map((file) => join(cwd, file)).find(existsSync);
};

/**
 * When the config imports "adminxjs", give it the modules this CLI runs, so both use the same copy even if several are
 * installed. From source, in the AdminX repository, that's src/, whose own imports start with "@/".
 */
const selfAliases = (): Record<string, string> => {
  const here = dirname(fileURLToPath(import.meta.url));
  if (import.meta.url.endsWith(".ts")) {
    const src = resolve(here, "..");
    return {
      "adminxjs/entities": join(src, "entities/index.ts"),
      adminxjs: join(src, "index.ts"),
      "@/": `${src}/`,
    };
  }
  return { "adminxjs/entities": join(here, "entities.js"), adminxjs: join(here, "index.js") };
};

/** Whether AdminX refused an entity definition. By name: the config may run another copy of the class. */
export const isDefinitionError = (error: unknown): error is Error =>
  error instanceof Error && error.name === "EntityDefinitionError";

export type LoadedConfig = { config: AdminxConfig; path: string };

/**
 * Load adminx.config.ts (or .js, .mjs, …) with its TypeScript and imports, fresh each time. Paths in its `entities`
 * come back absolute, so they're relative to the config file wherever the command runs.
 */
export const loadConfig = async (cwd: string, explicit?: string): Promise<LoadedConfig> => {
  const path = findConfig(cwd, explicit);
  if (!path) {
    throw new CliError(
      `No adminx.config.ts in ${cwd}.\nRun \`${runCommand("adminxjs")} init\` to create one, or pass --config <file>.`,
    );
  }
  const jiti = createJiti(import.meta.url, { moduleCache: false, alias: selfAliases() });
  let loaded: unknown;
  try {
    loaded = await jiti.import(path, { default: true });
  } catch (error) {
    // Thrown by defineEntity in one of the config's imports. The message says all there is to fix.
    if (isDefinitionError(error)) throw new CliError(error.message);
    throw new CliError(`Could not load ${relative(cwd, path)}:\n${(error as Error).stack ?? error}`);
  }
  const config = (typeof loaded === "function" ? await loaded() : loaded) as AdminxConfig | undefined;
  if (!config || typeof config !== "object" || !Array.isArray(config.entities)) {
    throw new CliError(
      `${relative(cwd, path)} must export a config as its default export: export default defineConfig({ entities: [...] })`,
    );
  }
  const folder = dirname(path);
  const entities = config.entities.map((entity) => (typeof entity === "string" ? resolve(folder, entity) : entity));
  return { config: { ...config, entities }, path };
};
