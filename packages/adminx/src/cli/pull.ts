import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

import { formatJson, schemaPathFrom } from "@/builder/json";
import { type Project, readProject } from "@/builder/project";
import { type AdminxConfig, resolveConfig } from "@/config";
import { createDatabase, reasonOf } from "@/core/database";
import { displayPath } from "@/load-entities";
import type { PulledTable } from "@/pull/definitions";
import { NoSuchTableError, type Pull, pullTables } from "@/pull/pull-tables";
import { findConfig, loadConfig } from "./load";
import { CliError, bold, cyan, dim, green, runCommand, yellow } from "./output";

export type PullOptions = {
  config?: string;
  /** Print the definitions instead of writing them. */
  dryRun?: boolean;
  /** Write a new config in JavaScript instead of TypeScript. */
  js?: boolean;
};

const DOCS = "https://github.com/Dilli-Raj-Timalsina/AdminX/blob/main/docs";

const CONFIG = `import { defineConfig } from "adminxjs";

/**
 * AdminX serves a REST API, API docs, an admin panel and MCP tools for the entities in the entities folder.
 * Every option: ${DOCS}/configuration.md
 */
export default defineConfig({
  entities: ["./entities"],

  // These tables were there before AdminX, so it leaves the database as it is when it starts. Remove this line to let
  // it create the tables of entities that you add.
  syncTables: false,

  // The Postgres database. Defaults to the DATABASE_URL environment variable.
  // database: process.env.DATABASE_URL,

  admin: { title: "Admin" },
  docs: { title: "API" },
});
`;

/** Where the project keeps its definitions, and the config file to write when it has none yet. */
type Place = { config: AdminxConfig; found: Project["found"]; folder: string; newConfig?: string };

const findPlace = async (cwd: string, { config: explicit, js }: PullOptions): Promise<Place> => {
  if (!findConfig(cwd, explicit)) {
    const newConfig = join(cwd, js ? "adminx.config.mjs" : "adminx.config.ts");
    const folder = join(cwd, "entities");
    // Definitions that are there already are the project's, although nothing serves them yet.
    const entities = existsSync(folder) ? [folder] : [];
    return { config: { entities: [] }, found: readProject({ entities }, newConfig).found, folder, newConfig };
  }
  const { config, path } = await loadConfig(cwd, explicit);
  const project = readProject(config, path);
  // A folder that the config lists and nobody has created yet.
  const missing = config.entities.find(
    (source): source is string => typeof source === "string" && !extname(source) && !existsSync(source),
  );
  const folder = project.folder ?? missing;
  if (!folder) {
    throw new CliError(
      `${displayPath(path)} doesn't list a folder for JSON definitions, so there's no place for new ones. Add "./entities" to its entities array, and run this again.`,
    );
  }
  return { config, found: project.found.filter(({ file }) => file !== resolve(folder)), folder };
};

/** A file for each table. A name that's taken, maybe in other letter case, gets a number. */
const nameFiles = (folder: string, tables: readonly PulledTable[]): Map<string, PulledTable> => {
  const files = new Map<string, PulledTable>();
  const taken = new Set<string>();
  for (const table of tables) {
    let name = table.table;
    for (let number = 2; taken.has(name.toLowerCase()) || existsSync(join(folder, `${name}.json`)); number++) {
      name = `${table.table}-${number}`;
    }
    taken.add(name.toLowerCase());
    files.set(join(folder, `${name}.json`), table);
  }
  return files;
};

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;

const describe = (files: ReadonlyMap<string, PulledTable>, { known, skipped }: Pull): string => {
  const lines = [...files].flatMap(([file, { definition, notes }]) => [
    `  ${green("+")} ${displayPath(file)} ${dim(count(definition.fields.length, "field"))}`,
    ...notes.map((note) => `      ${note}`),
  ]);
  if (known.length) lines.push(`  ${dim("=")} ${known.join(", ")}: in the project already`);
  lines.push(...skipped.map(({ table, reason }) => `  ${yellow("-")} ${table}: skipped, because ${reason}`));
  return lines.join("\n");
};

/**
 * Writes a definition for each table that's in the database and not in the project, and a config if there's none.
 * It only reads the database. Resolves to the exit code: 1 when a table that was asked for can't be pulled.
 */
export const pull = async (cwd: string, tables: readonly string[], options: PullOptions = {}): Promise<number> => {
  const { config, found, folder, newConfig } = await findPlace(cwd, options);
  const { database, logger } = resolveConfig({ ...config, entities: [] });
  const db = createDatabase(database, logger);
  let result: Pull;
  try {
    result = await pullTables(db.query, found, tables);
  } catch (error) {
    if (error instanceof NoSuchTableError) throw new CliError(error.message);
    throw new Error(`Could not read the database tables on ${db.description}: ${reasonOf(error)}`, { cause: error });
  } finally {
    await db.close();
  }
  const { schema, pulled, known, skipped } = result;
  if (!pulled.length && !known.length && !skipped.length) {
    throw new CliError(
      schema
        ? `There are no tables in the schema ${schema} on ${db.description}. For another schema, add ?options=-csearch_path%3D<schema> to DATABASE_URL.`
        : `The connection to ${db.description} has no schema: none in its search_path exists.`,
    );
  }

  const files = nameFiles(folder, pulled);
  const $schema = schemaPathFrom(folder);
  const contents = [...files].map(([file, { definition }]) => ({
    file,
    content: `${formatJson({ ...($schema && { $schema }), ...definition })}\n`,
  }));
  // Standard output is only for the definitions when those were asked for.
  const say = options.dryRun ? console.error : console.log;
  const code = tables.some((name) => skipped.some(({ table }) => table === name)) ? 1 : 0;
  const source = `${bold(schema ?? "")} on ${db.description}`;
  if (options.dryRun) {
    for (const { file, content } of contents) process.stdout.write(`// ${displayPath(file)}\n${content}`);
    say(`\nNothing was written. From ${source}, this would add:\n\n${describe(files, result)}\n`);
    return code;
  }

  if (pulled.length) mkdirSync(folder, { recursive: true });
  for (const { file, content } of contents) writeFileSync(file, content, { flag: "wx" });
  if (newConfig && pulled.length) writeFileSync(newConfig, CONFIG, { flag: "wx" });
  say(
    `\nRead ${count(pulled.length + known.length + skipped.length, "table")} of ${source}:\n\n${describe(files, result)}\n`,
  );
  if (!pulled.length) return code;

  if (newConfig) say(`  ${green("+")} ${displayPath(newConfig)}\n`);
  say(`Next:

  1. Look through the definitions. The labels, options and rules in them are yours to change:
     ${dim(`${DOCS}/entities.md`)}
  2. Run ${cyan(`${runCommand()} dev`)}, then open http://localhost:8080/admin

AdminX has no sign-in of its own, and changes the rows of these tables. Keep it where only you can reach it, or behind
the sign-in of your app: ${dim(`${DOCS}/configuration.md#mounting-in-an-express-app`)}
`);
  return code;
};
