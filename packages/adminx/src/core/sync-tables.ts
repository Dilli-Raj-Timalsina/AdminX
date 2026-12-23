import type { IEntity } from "@/entities";
import type { Logger } from "@/logger";
import { type Change, compareTables, namesOf } from "@/migrate/compare";
import { readLiveTables } from "@/migrate/live-tables";
import type { Database } from "./database";

type PostgresError = { code?: string; schema?: string };

const [UNIQUE_VIOLATION, DUPLICATE_OBJECT, DUPLICATE_TABLE] = ["23505", "42710", "42P07"];

/** Whether another server has just created the same thing. IF NOT EXISTS doesn't see what's created at the same time. */
const isTaken = ({ code, schema }: PostgresError) =>
  code === DUPLICATE_OBJECT || code === DUPLICATE_TABLE || (code === UNIQUE_VIOLATION && schema === "pg_catalog");

/** Makes a change. False when a unique index can't be, because rows repeat its values: that's for a person to put right. */
const make = async (db: Pick<Database, "query">, { statements }: Change): Promise<boolean> => {
  try {
    for (const { sql } of statements) {
      await db.query(sql).catch((error: PostgresError) => {
        if (!isTaken(error)) throw error;
        return db.query(sql); // It's there now, so this does nothing.
      });
    }
    return true;
  } catch (error) {
    if ((error as PostgresError).code === UNIQUE_VIOLATION) return false;
    throw error;
  }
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
  for (const { table, changes } of compareTables(entities, live)) {
    const left: string[] = [];
    for (const change of changes) {
      if (!change.automatic || !(await make(db, change))) left.push(change.summary);
    }
    if (left.length) {
      logger.warn(`Table "${table}" doesn't match its definition. \`npx adminx migrate\` would ${left.join("; ")}.`);
    }
  }
  logger.info(`Database tables ready: ${entities.map((entity) => entity.dbConfig.tableName).join(", ")}`);
};
