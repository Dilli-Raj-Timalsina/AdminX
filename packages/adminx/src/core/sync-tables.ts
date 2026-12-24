import type { IEntity } from "@/entities";
import type { Logger } from "@/logger";
import { type Change, compareTables, inOrder, namesOf } from "@/migrate/compare";
import { readLiveTables } from "@/migrate/live-tables";
import type { Database } from "./database";

type PostgresError = { code?: string; schema?: string };

const [UNIQUE_VIOLATION, FOREIGN_KEY_VIOLATION, DEADLOCK] = ["23505", "23503", "40P01"];
const [DUPLICATE_OBJECT, DUPLICATE_TABLE] = ["42710", "42P07"];
/** The first two characters of Postgres's codes for a statement that it can't run, or won't for this user. */
const REFUSED = "42";

/** Whether another server has just created the same thing. IF NOT EXISTS doesn't see what's created at the same time. */
const isTaken = ({ code, schema }: PostgresError) =>
  code === DUPLICATE_OBJECT || code === DUPLICATE_TABLE || (code === UNIQUE_VIOLATION && schema === "pg_catalog");

const MAX_ATTEMPTS = 5;

/** Runs a statement that other servers can be running at the same time. */
const run = async (db: Pick<Database, "query">, sql: string, attempt = 1): Promise<void> => {
  try {
    await db.query(sql);
  } catch (error) {
    const { code } = error as PostgresError;
    // Making a foreign key locks both tables, and two servers can each hold the one that the other waits for.
    const isWorthRepeating = isTaken(error as PostgresError) || code === DEADLOCK;
    if (isWorthRepeating && attempt < MAX_ATTEMPTS) return run(db, sql, attempt + 1);
    // What has IF NOT EXISTS does nothing the second time. A constraint is refused each time, because it's there.
    if (code !== DUPLICATE_OBJECT) throw error;
  }
};

/** Makes the changes that startup may make. Returns the ones that are left, for a person to look at. */
const makeAutomatic = async (db: Pick<Database, "query">, changes: readonly Change[]): Promise<Change[]> => {
  const left: Change[] = [];
  for (const change of changes) {
    if (!change.automatic) {
      left.push(change);
      continue;
    }
    try {
      for (const { sql } of change.statements) await run(db, sql);
    } catch (error) {
      const { code = "" } = error as PostgresError;
      // The rows are in the way: some repeat a value, or refer to nothing.
      if (code === UNIQUE_VIOLATION || code === FOREIGN_KEY_VIOLATION) left.push(change);
      else if (change.otherwise && code.startsWith(REFUSED)) left.push(...(await makeAutomatic(db, change.otherwise)));
      else throw error;
    }
  }
  return left;
};

/**
 * Create the tables and indexes that are missing, at startup. The columns of a table that exists stay as they are:
 * when they don't match the definition, this logs what `adminx migrate` would change, so it shows up at boot instead
 * of as failed requests.
 */
export const syncEntityTables = async (
  db: Pick<Database, "query">,
  entities: IEntity[],
  logger: Logger,
): Promise<void> => {
  const live = await readLiveTables(db.query, namesOf(entities));
  const left = new Map<string, string[]>();
  for (const { table, change } of inOrder(compareTables(entities, live))) {
    const summaries = (await makeAutomatic(db, [change])).map(({ summary }) => summary);
    if (summaries.length) left.set(table, [...(left.get(table) ?? []), ...summaries]);
  }
  for (const [table, summaries] of left) {
    logger.warn(`Table "${table}" doesn't match its definition. \`npx adminx migrate\` would ${summaries.join("; ")}.`);
  }
  logger.info(`Database tables ready: ${entities.map((entity) => entity.dbConfig.tableName).join(", ")}`);
};
