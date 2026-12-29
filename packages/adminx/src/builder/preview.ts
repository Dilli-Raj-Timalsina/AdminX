import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { columnDefinitions, generateTable, indexDefinitions } from "@/core/table-definition";
import { type EntityDefinition, type IEntity, findEntityWarnings, resolveEntity } from "@/entities";
import { type FoundDefinition, displayPath } from "@/load-entities";
import { ENTITY_ACTIONS } from "@/mcp/server";
import { formatJson, schemaPathFrom } from "./json";
import { BuilderError, type Project, keyOf, nameOf, problemLines, resolveIfValid } from "./project";

/** What one definition would do to the project. */
export type EntityChange = {
  action: "create" | "change" | "none";
  /** The file to write, as an absolute path. */
  file: string;
  /** What the file holds now, if it exists. */
  before?: string;
  /** What it would hold. */
  content: string;
  entity: IEntity;
  /** For a change: what's different, in words. */
  differences: string[];
  /** Whether a table that already exists would no longer match the definition. */
  tableDiffers: boolean;
};

export type Preview = {
  id: string;
  changes: EntityChange[];
  warnings: string[];
  /** Every entity the project would have, for the ones that refer to each other. */
  entities: IEntity[];
};

/** An entity, and all the ones of the project at the same time. */
type InProject = { entity: IEntity; entities: readonly IEntity[] };

/** What's different between two versions of an entity, in words made only of its names and SQL. */
const compare = ({ entity: before, entities: projectBefore }: InProject, { entity: after, entities }: InProject) => {
  const differences: string[] = [];
  const [tableBefore, table] = [before.dbConfig.tableName, after.dbConfig.tableName];
  if (tableBefore !== table) {
    differences.push(
      `uses the table "${table}" instead of "${tableBefore}", which stays in the database with its rows`,
    );
  }

  const [columnsBefore, columns] = [columnDefinitions(before, projectBefore), columnDefinitions(after, entities)];
  let tableDiffers = false;
  for (const [name, sql] of columns) {
    const sqlBefore = columnsBefore.get(name);
    if (sqlBefore === sql) continue;
    tableDiffers = true;
    differences.push(
      sqlBefore === undefined
        ? `adds the column ${name} (${sql})`
        : `changes the column ${name} from ${sqlBefore} to ${sql}`,
    );
  }
  for (const name of columnsBefore.keys()) {
    if (columns.has(name)) continue;
    tableDiffers = true;
    differences.push(`no longer has the column ${name}, which stays in the database with its values`);
  }

  const [indexesBefore, indexes] = [indexDefinitions(before), indexDefinitions(after)];
  const added = indexes.filter((index) => !indexesBefore.includes(index)).length;
  const removed = indexesBefore.filter((index) => !indexes.includes(index)).length;
  if (tableBefore === table && added) differences.push(`adds ${added === 1 ? "an index" : `${added} indexes`}`);
  if (tableBefore === table && removed) {
    differences.push(`no longer defines ${removed === 1 ? "an index" : `${removed} indexes`}`);
  }

  // Fields whose column is the same, and whose rules, labels or inputs aren't.
  const fieldsBefore = new Map(before.fields.map((field) => [field.dbConfig.columnName, JSON.stringify(field)]));
  const restyled = after.fields
    .filter((field) => {
      const name = field.dbConfig.columnName;
      return columnsBefore.get(name) === columns.get(name) && fieldsBefore.get(name) !== JSON.stringify(field);
    })
    .map((field) => field.dbConfig.columnName);
  if (restyled.length) differences.push(`changes the rules, names or inputs of ${restyled.join(", ")}`);
  if (JSON.stringify(before.display) !== JSON.stringify(after.display)) {
    differences.push("changes the entity's names or description");
  }
  // Such as the order of the fields, which decides the order of the inputs and columns in the admin panel.
  if (!differences.length && JSON.stringify(before) !== JSON.stringify(after)) {
    differences.push("changes the order of the fields, or other settings");
  }
  return { differences, tableDiffers: tableDiffers && tableBefore === table };
};

const contentOf = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

/** File names are compared without their case: on macOS and Windows, Tasks.json and tasks.json are one file. */
const sameFile = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase();

/** How an agent changes the tables that exist. The command asks a person who runs it, and needs --yes from an agent. */
export const HOW_TO_MIGRATE =
  "run `npx adminx migrate --dry-run`, show the person what it would change, and run `npx adminx migrate --yes` once they agree";

const warningsAbout = (changes: EntityChange[]): string[] => {
  const warnings: string[] = [];
  const tables = changes.filter(({ tableDiffers }) => tableDiffers).map(({ entity }) => entity.dbConfig.tableName);
  if (tables.length) {
    warnings.push(
      `A table that already exists doesn't change with its definition, and requests can fail until it does. That may go for ${tables.map((table) => `"${table}"`).join(", ")}. After you apply this, ${HOW_TO_MIGRATE}. It says which options to add when only the person can decide something, such as whether a field has a new name, or what to put in the rows that are there. Never delete a table or a column to get there without their agreement.`,
    );
  }
  warnings.push(...findEntityWarnings(changes.map(({ entity }) => entity)));
  return warnings;
};

/**
 * What adding or changing these definitions would do, without doing it. Throws a `BuilderError` that lists every
 * problem, in them or in the rest of the project, since AdminX starts only when all definitions are right.
 */
export const previewDefinitions = (project: Project, definitions: readonly unknown[]): Preview => {
  const { found, folder, configFile } = project;
  const existing = definitions.map((definition) => {
    const key = keyOf(definition);
    return key === undefined ? undefined : found.find((other) => keyOf(other.definition) === key);
  });
  const inCode = existing.filter((other) => other && !other.file).map((other) => `"${keyOf(other?.definition)}"`);
  if (inCode.length) {
    throw new BuilderError(
      `${inCode.join(", ")}: defined in the project's code, not in a JSON file, so this can't change it. Edit the file that ${displayPath(configFile)} imports it from, or choose another key for a new entity.`,
    );
  }

  if (!folder && existing.includes(undefined)) {
    throw new BuilderError(
      `${displayPath(configFile)} doesn't list a folder for JSON definitions, so there's no place for a new one. Create a folder named entities next to it, add "./entities" to its entities array, and call preview_entities again.`,
    );
  }

  // Problems in the definitions themselves first: a file can only be named once its table is known.
  const others = found.filter((other) => !existing.includes(other));
  const proposed = definitions.map((definition): FoundDefinition => ({ definition }));
  const readable = others.filter(({ unreadable }) => !unreadable);
  const all = [...readable, ...proposed];
  const problems = problemLines(
    all,
    [...readable.map(nameOf), ...proposed.map((_, index) => `entities[${index}]`)],
    readable.length < others.length,
  );
  const refuse = (lines: string[]) => {
    const count = lines.length === 1 ? "a problem" : `${lines.length} problems`;
    throw new BuilderError(
      `Nothing was previewed, because of ${count}:\n${lines.map((line) => `- ${line}`).join("\n")}`,
    );
  };
  if (problems.length) refuse(problems);
  const entitiesBefore = found.flatMap(({ definition }) => resolveIfValid(definition) ?? []);
  const entities = all.map(({ definition }) => resolveEntity(definition as EntityDefinition));

  const changes = definitions.map((given, index): EntityChange => {
    const { $schema, ...definition } = given as EntityDefinition;
    const entity = resolveEntity(definition);
    const current = existing[index];
    const file = current?.file ?? join(folder as string, `${entity.dbConfig.tableName}.json`);
    const taken = readable.find((other) => sameFile(file, other.file));
    if (taken) refuse([`${nameOf(taken)}: holds another entity, "${keyOf(taken.definition)}". Rename that file first`]);

    const schema = (current?.definition as EntityDefinition | undefined)?.$schema ?? schemaPathFrom(dirname(file));
    const content = `${formatJson({ ...((schema ?? $schema) && { $schema: schema ?? $schema }), ...definition })}\n`;
    const before = contentOf(file);
    if (before === undefined) return { action: "create", file, content, entity, differences: [], tableDiffers: false };

    const was = resolveIfValid(current?.definition);
    const compared = was
      ? compare({ entity: was, entities: entitiesBefore }, { entity, entities })
      : { differences: ["replaces a definition that AdminX couldn't read"], tableDiffers: true };
    const action = compared.differences.length ? "change" : "none";
    return { action, file, before, content, entity, ...compared };
  });

  // A file that can't be read is only fine when a definition replaces it.
  const broken = others.filter(
    ({ unreadable, file }) => unreadable && !changes.some((change) => sameFile(change.file, file)),
  );
  if (broken.length) refuse(problemLines(broken));

  const hash = createHash("sha256").update(
    JSON.stringify(changes.map(({ file, before, content }) => [file, before, content])),
  );
  return { id: hash.digest("hex").slice(0, 12), changes, warnings: warningsAbout(changes), entities };
};

/** The preview as the agent gets it. */
export const describePreview = ({ id, changes, warnings, entities }: Preview, { paths }: Project) => ({
  preview: id,
  entities: changes.map(({ action, file, entity, differences }) => {
    const { tableName } = entity.dbConfig;
    return {
      name: entity.display.singularName,
      action,
      file: displayPath(file),
      table: tableName,
      ...(action === "change" && { differences }),
      ...(action === "create" && { sql: generateTable(entity, entities) }),
      restPath: `${paths.api}/${tableName}`,
      ...(paths.admin && { adminPage: `${paths.admin}/${tableName}/list` }),
      ...(paths.mcp && { tools: ENTITY_ACTIONS.map((action) => `${tableName}_${action}`) }),
    };
  }),
  ...(warnings.length && { warnings }),
});

const MAX_NAMES = 12;

/** What to ask the person. It's made of file names, column names and SQL, never of text the agent wrote. */
export const approvalQuestion = ({ changes, warnings, entities }: Preview): string => {
  const toWrite = changes.filter(({ action }) => action !== "none");
  const describeColumn = ({ dbConfig: { columnName, references, onDelete } }: IEntity["fields"][number]) => {
    const target = references && entities.find(({ key }) => key === references)?.dbConfig.tableName;
    return target ? `${columnName} → ${target}${onDelete === "cascade" ? " (deleted together)" : ""}` : columnName;
  };
  const lines = toWrite.map(({ action, file, entity, differences }) => {
    const { tableName } = entity.dbConfig;
    if (action === "change") return `Change ${displayPath(file)}, table "${tableName}": ${differences.join("; ")}.`;
    const names = entity.fields.map(describeColumn);
    const more = names.length > MAX_NAMES ? ` and ${names.length - MAX_NAMES} more` : "";
    return `Create ${displayPath(file)}, table "${tableName}": ${names.slice(0, MAX_NAMES).join(", ")}${more}.`;
  });
  const list = lines.length === 1 ? lines[0] : lines.map((line) => `- ${line}`).join("\n");
  const differs = toWrite.some(({ tableDiffers }) => tableDiffers);
  const note = differs
    ? "\n\nThis changes only the definition. A table that already exists stays as it is until you or the agent run `adminx migrate`."
    : "";
  return `${list}${note}${warnings.length && !differs ? `\n\n${warnings.join("\n")}` : ""}`;
};

/** Writes the previewed files. Returns the ones it wrote, as they're shown to people. */
export const writePreview = ({ changes }: Preview): string[] =>
  changes
    .filter(({ action }) => action !== "none")
    .map(({ file, before, content }) => {
      mkdirSync(dirname(file), { recursive: true });
      // "wx" refuses to replace a file that appeared since the preview.
      writeFileSync(file, content, { flag: before === undefined ? "wx" : "w" });
      return displayPath(file);
    });
