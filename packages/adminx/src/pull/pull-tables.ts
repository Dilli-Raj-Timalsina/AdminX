import { keyOf, resolveIfValid } from "@/builder/project";
import type { Database } from "@/core/database";
import { quoteExisting } from "@/core/sql";
import { type EntityDefinition, type IEntity, findEntityProblems, resolveEntity } from "@/entities";
import { INTEGER_RANGES } from "@/entities/columns";
import { toSnakeCase } from "@/entities/resolve";
import { closest } from "@/entities/shape";
import { getPrimaryKeyField } from "@/entities/utils";
import type { FoundDefinition } from "@/load-entities";
import { compareTables } from "@/migrate/compare";
import { type PulledTable, type SkippedTable, type Target, toDefinitions } from "./definitions";
import { type FoundTable, readFoundTables } from "./read-tables";

/** Tables in which other tools keep track of what they did to the database. They hold nothing for people to edit. */
const BOOKKEEPING = new Set([
  "__drizzle_migrations",
  "__efmigrationshistory",
  "_prisma_migrations",
  "_sqlx_migrations",
  "alembic_version",
  "ar_internal_metadata",
  "databasechangelog",
  "databasechangeloglock",
  "django_migrations",
  "flyway_schema_history",
  "goose_db_version",
  "knex_migrations",
  "knex_migrations_lock",
  "kysely_migration",
  "kysely_migration_lock",
  "migrations",
  "pgmigrations",
  "schema_migrations",
  "sequelizemeta",
  "typeorm_metadata",
]);

/** A table that somebody asked for and the database doesn't have. The message says which it has. */
export class NoSuchTableError extends Error {}

export type Pull = {
  /** The schema that was read, or null when the connection's search_path names none that exists. */
  schema: string | null;
  pulled: PulledTable[];
  /** Tables that the project has a definition for already. */
  known: string[];
  skipped: SkippedTable[];
};

const tableOf = (definition: unknown): string | undefined => {
  const { dbConfig } = definition as Partial<EntityDefinition>;
  const key = keyOf(definition);
  return typeof dbConfig?.tableName === "string" ? dbConfig.tableName : key && toSnakeCase(key);
};

const toTarget = (entity: IEntity): Target => {
  const { columnName, type } = getPrimaryKeyField(entity).dbConfig;
  return { key: entity.key, table: entity.dbConfig.tableName, idColumn: columnName, idType: type };
};

/** Why AdminX can't open some of a table's records by their bigint id, if there are any. */
const findHugeId = async (query: Database["query"], table: FoundTable): Promise<string | undefined> => {
  const [name, ...others] = table.indexes.find(({ primary }) => primary)?.columns ?? [];
  const column = table.columns.find((other) => other.name === name);
  if (others.length || !table.readable || column?.baseType !== "bigint") return undefined;
  const id = quoteExisting(column.name);
  const { rows } = await query(
    `SELECT min(${id})::TEXT AS min, max(${id})::TEXT AS max FROM ${quoteExisting(table.name)}`,
  );
  const [lowest, highest] = INTEGER_RANGES.integer as readonly [number, number];
  const { min, max } = rows[0];
  if (min === null || (BigInt(min) >= BigInt(lowest) && BigInt(max) <= BigInt(highest))) return undefined;
  return `its ids go up to ${max}, and AdminX's integers up to ${highest}`;
};

/**
 * Reads the database's tables, and makes a definition for each that `found`, the project's own ones, doesn't have yet.
 * With `names`, only for those. It changes nothing, and writes nothing.
 */
export const pullTables = async (
  query: Database["query"],
  found: readonly FoundDefinition[],
  names: readonly string[] = [],
): Promise<Pull> => {
  const { schema, tables } = await readFoundTables(query);
  const all = tables.map(({ name }) => name);
  for (const name of names) {
    if (all.includes(name)) continue;
    const meant = closest(name, all);
    const instead = meant ? `Did you mean ${meant}?` : all.length ? `It has ${all.join(", ")}.` : "It has none.";
    throw new NoSuchTableError(`There's no table ${JSON.stringify(name)} in the schema ${schema}. ${instead}`);
  }

  const definitions = found.flatMap(({ definition }) => (definition === undefined ? [] : [definition]));
  const defined = new Set(definitions.map(tableOf));
  const asked = tables.filter(({ name }) => !names.length || names.includes(name));
  const known = asked.filter(({ name }) => defined.has(name)).map(({ name }) => name);
  const skipped: SkippedTable[] = [];
  let left: FoundTable[] = [];
  for (const table of asked) {
    if (defined.has(table.name)) continue;
    const isBookkeeping = !names.length && BOOKKEEPING.has(table.name.toLowerCase());
    const reason = isBookkeeping ? "another tool keeps track of its migrations in it" : await findHugeId(query, table);
    if (reason) skipped.push({ table: table.name, reason });
    else left.push(table);
  }

  const entities = definitions.flatMap((definition) => resolveIfValid(definition) ?? []);
  const keys = new Set(definitions.flatMap((definition) => keyOf(definition) ?? []));
  for (;;) {
    const result = toDefinitions(left, entities.map(toTarget), keys);
    // Every definition should pass the checks. If one doesn't, the others are still good, but not to refer to it.
    const problems = new Map<string, string>();
    const made = result.pulled.map(({ definition }) => definition);
    for (const { entity, where, message } of findEntityProblems([...definitions, ...made])) {
      const table = result.pulled[entity - definitions.length]?.table;
      if (table) problems.set(table, `AdminX refuses its definition. ${where}: ${message}`);
    }
    if (problems.size) {
      left = left.filter(({ name }) => !problems.has(name));
      skipped.push(...[...problems].map(([table, reason]) => ({ table, reason })));
      continue;
    }

    const comparisons = compareTables([...entities, ...made.map(resolveEntity)], tables);
    const pulled = result.pulled.map(({ notes, ...table }) => {
      const changes = comparisons.find((comparison) => comparison.table === table.table)?.changes ?? [];
      const summaries = changes.map(({ summary }) => summary).join("; ");
      const differs = `The table differs from what AdminX would make. \`adminx migrate\` would ${summaries}.`;
      return { ...table, notes: summaries ? [...notes, differs] : notes };
    });
    return {
      schema,
      pulled,
      known,
      skipped: [...skipped, ...result.skipped].sort((a, b) => (a.table < b.table ? -1 : 1)),
    };
  }
};
