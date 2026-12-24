import type { Database } from "@/core/database";
import type { IEntity } from "@/entities";
import {
  type Change,
  type Check,
  MigrationError,
  type Problem,
  type TableComparison,
  type TableRequests,
  compareTables,
  inOrder,
  namesOf,
} from "./compare";
import { type LiveTable, readLiveTables } from "./live-tables";
import { toSql } from "./statement";

/** What it takes to make the database match the definitions, as it was when it was compared. */
export type Migration = {
  tables: TableComparison[];
  /** What was read from the database, to notice when it changes in the meantime. */
  live: LiveTable[];
  /** The names that were looked up. */
  names: string[];
};

type PostgresError = Error & { code?: string; detail?: string; hint?: string };

/** Two classes of Postgres's error codes, which are the first two characters: a value it can't read, and a query it can't run. */
const [DATA_EXCEPTION, QUERY_REFUSED] = ["22", "42"];

const runCheck = async (query: Database["query"], check: Check): Promise<Problem | undefined> => {
  try {
    const { rows } = await query<Record<string, string>>(check.sql, check.values);
    return check.problem(Object.fromEntries(Object.entries(rows[0]).map(([name, count]) => [name, Number(count)])));
  } catch (error) {
    const { code = "", message } = error as PostgresError;
    // Such as `invalid input syntax for type integer: "abc"`, for a value that isn't a number.
    if (code.startsWith(DATA_EXCEPTION)) {
      return check.whenUnreadable && { reason: message, solutions: check.whenUnreadable };
    }
    if (code.startsWith(QUERY_REFUSED)) return { reason: message, solutions: [] };
    throw error;
  }
};

/** Compares the database with the definitions, and finds out what stands in the way. Changes nothing. */
export const planMigration = async (
  query: Database["query"],
  entities: readonly IEntity[],
  requests?: ReadonlyMap<string, TableRequests>,
): Promise<Migration> => {
  const names = namesOf(entities);
  const live = await readLiveTables(query, names);
  const tables = compareTables(entities, live, requests);
  for (const change of tables.flatMap(({ changes }) => changes)) {
    for (const check of change.checks ?? []) change.problem ??= await runCheck(query, check);
  }
  return { tables, live, names };
};

/** Every change, in the order they're made in. */
export const changesOf = ({ tables }: Migration): Change[] => inOrder(tables).map(({ change }) => change);

type Transaction = NonNullable<Database["transaction"]>;

/** Any number, as long as every migration uses the same one. */
const MIGRATION_LOCK = 4_279_336_120;

/**
 * Makes the migration's changes in one transaction: all of them, or none. Returns false, without changing anything,
 * when the tables aren't as they were when it was planned.
 */
export const applyMigration = (transaction: Transaction, migration: Migration): Promise<boolean> =>
  transaction(async (query) => {
    // One migration at a time. When several servers start at once, the others wait here, and find nothing left to do.
    await query("SET LOCAL lock_timeout = '5min'");
    await query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]).catch((error: PostgresError) => {
      if (error.code !== "55P03") throw error;
      throw new MigrationError("Another migration of this database is running. Try again when it's done.");
    });
    const live = await readLiveTables(query, migration.names);
    if (JSON.stringify(live) !== JSON.stringify(migration.live)) return false;

    // While a change waits for a busy table, everything else that uses the table waits behind it.
    await query("SET LOCAL lock_timeout = '10s'");
    for (const statement of changesOf(migration).flatMap(({ statements }) => statements)) {
      await query(statement.sql, statement.values).catch(({ code, message, detail, hint }: PostgresError) => {
        const reason =
          code === "55P03"
            ? "Something else is using the table, and wasn't done after 10 seconds. Try again when it is."
            : [message, detail, hint].filter(Boolean).join("\n");
        throw new MigrationError(`Nothing was changed. Postgres refused this:\n\n${toSql(statement)}\n\n${reason}`);
      });
    }
    return true;
  });
