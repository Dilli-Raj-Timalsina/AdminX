import { Pool, types } from "pg";

import type { Logger } from "@/logger";

/**
 * Anything AdminX can run its queries on: a node-postgres `Pool` or `Client`, or a wrapper with the same `query`.
 * AdminX only ever calls `query` with a `{ text, values, types }` object.
 */
export interface Queryable {
  query(config: { text: string; values?: unknown[]; types?: unknown }): Promise<{ rows: any[] }>;
}

/** node-postgres pool options, such as `{ host, port, user, password, database, ssl, max }`. */
export type PoolOptions = {
  connectionString?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: unknown;
  max?: number;
  [option: string]: unknown;
};

/**
 * Which Postgres database to use: a connection string such as `postgres://user:pass@localhost:5432/app`, pool
 * options, or a pool your app already has. With a pool of yours, AdminX never closes it.
 */
export type DatabaseOption = string | PoolOptions | Queryable;

type Query = <Row = Record<string, any>>(text: string, values?: unknown[]) => Promise<{ rows: Row[] }>;

export interface Database {
  query: Query;
  /**
   * Runs `work` in one transaction: what it does is kept as a whole or, when it throws, not at all. Undefined when the
   * app passed something other than a pool: a transaction belongs to one connection, and a wrapper with only `query`
   * may run each query on another.
   */
  transaction?<Result>(work: (query: Query) => Promise<Result>): Promise<Result>;
  /** Closes the pool if AdminX created it. */
  close(): Promise<void>;
  /** Where it connects, without the password, for messages: "localhost:5432/app". */
  readonly description: string;
}

/** The digits that every JavaScript number keeps. */
const EXACT_DIGITS = 15;

/** A number, or its text when a JavaScript number would change its value. */
const toExactNumber = (value: string): number | string => {
  const digits = value.replace(/[-.]/g, "").replace(/^0+/, "");
  return digits.length > EXACT_DIGITS ? value : Number(value);
};

/** `2025-01-31 15:15:00.123456+05:45`, as Postgres writes a TIMESTAMPTZ. An old one's offset can have seconds. */
const INSTANT = /^(\d+)-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?( BC)?$/;

/**
 * A moment as ISO 8601 text in UTC, with every digit that Postgres keeps: a Date has only milliseconds, so filtering by
 * one that was returned would miss its row. One without microseconds is written as a Date writes it.
 */
const toInstant = (value: string): string => {
  const [text, year, month, day, hours, minutes, seconds, fraction = "", sign, ...rest] = INSTANT.exec(value) ?? [];
  if (text === undefined) return value; // "infinity"
  const [offsetHours, offsetMinutes = 0, offsetSeconds = 0, isBefore] = rest;
  const direction = sign === "-" ? 1 : -1;
  const date = new Date(0);
  date.setUTCFullYear(isBefore ? 1 - Number(year) : Number(year), Number(month) - 1, Number(day));
  date.setUTCHours(
    Number(hours) + direction * Number(offsetHours),
    Number(minutes) + direction * Number(offsetMinutes),
    Number(seconds) + direction * Number(offsetSeconds),
  );
  return date.toISOString().replace(/\d+Z$/, `${fraction.padEnd(fraction.length > 3 ? 6 : 3, "0")}Z`);
};

/**
 * How AdminX reads some types, where node-postgres does something else:
 *
 * - A DATE is a calendar day and a TIMESTAMP what a clock on the wall shows: neither is an instant. node-postgres would
 *   read them in the server's time zone and turn them into a Date, which serializes as another day or time unless that
 *   zone is UTC. These return their text instead: YYYY-MM-DD, and ISO 8601 without an offset, such as
 *   2025-01-31T09:30:00.
 * - A TIMESTAMPTZ is an instant, and returns the text of a Date with the microseconds that a Date would lose, such as
 *   2025-01-31T09:30:00.123456Z.
 * - BIGINT and NUMERIC, which tables that AdminX didn't make can have, are numbers, as their fields say. node-postgres
 *   returns all of them as text.
 */
const PARSERS = new Map<number, (value: string) => unknown>([
  [types.builtins.DATE, (value) => value],
  [types.builtins.TIMESTAMP, (value) => value.replace(" ", "T")],
  [types.builtins.TIMESTAMPTZ, toInstant],
  [types.builtins.INT8, toExactNumber],
  [types.builtins.NUMERIC, toExactNumber],
]);

/** Set on each query rather than globally, so the app's own queries and pools are left alone. */
export const queryTypes = {
  getTypeParser: (oid: number, format?: any) => PARSERS.get(oid) ?? types.getTypeParser(oid, format),
};

const isQueryable = (option: DatabaseOption): option is Queryable =>
  typeof option === "object" && option !== null && typeof (option as Queryable).query === "function";

const queryOn =
  (connection: Queryable): Query =>
  (text, values) =>
    connection.query({ text, values, types: queryTypes });

type PoolClient = Queryable & {
  on(event: "error", listener: () => void): unknown;
  off(event: "error", listener: () => void): unknown;
  release(destroy?: boolean): void;
};
type PoolLike = Queryable & { connect(): Promise<PoolClient>; totalCount: number; options?: unknown };

/** Whether it's a node-postgres pool, from whichever copy of the package. Only a pool counts its connections. */
const isPool = (connection: Queryable): connection is PoolLike =>
  typeof (connection as PoolLike).connect === "function" && typeof (connection as PoolLike).totalCount === "number";

const transactionOn =
  (pool: PoolLike): NonNullable<Database["transaction"]> =>
  async (work) => {
    const client = await pool.connect();
    // A connection that breaks fails the query that was running, which says enough. Without a listener, it would also
    // crash the process.
    const ignore = () => {};
    client.on("error", ignore);
    const query = queryOn(client);
    let broken = false;
    try {
      await query("BEGIN");
      const result = await work(query);
      await query("COMMIT");
      return result;
    } catch (error) {
      await query("ROLLBACK").catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.off("error", ignore);
      client.release(broken);
    }
  };

const describeOptions = (options: PoolOptions): string => {
  if (options.connectionString) {
    try {
      const url = new URL(options.connectionString);
      return `${url.hostname}${url.port ? `:${url.port}` : ""}${url.pathname}`;
    } catch {
      return "the database in the connection string";
    }
  }
  // What's left out, node-postgres takes from the same variables.
  const { PGHOST = "localhost", PGPORT = 5432, PGDATABASE = "" } = process.env;
  return `${options.host ?? PGHOST}:${options.port ?? PGPORT}/${options.database ?? PGDATABASE}`;
};

const MISSING_DATABASE =
  "AdminX needs a Postgres database. Set DATABASE_URL, such as postgres://user:password@localhost:5432/app, or pass `database` to adminx().";

/** The default: DATABASE_URL, or node-postgres's own PGHOST, PGDATABASE and other PG* variables. */
const databaseFromEnv = (): PoolOptions => {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL };
  if (process.env.PGHOST || process.env.PGDATABASE) return {};
  throw new Error(MISSING_DATABASE);
};

/**
 * What went wrong, in words. A host with several addresses, as localhost has with 127.0.0.1 and ::1, fails with an
 * error that has no message of its own, and one for each address.
 */
export const reasonOf = (error: unknown): string => {
  const { message, errors } = error as AggregateError;
  return message || (errors?.length ? errors.map(reasonOf).join(", ") : String(error));
};

/** Connect to the database lazily: the pool opens connections on the first query. */
export const createDatabase = (option: DatabaseOption | undefined, logger: Logger): Database => {
  if (option !== undefined && isQueryable(option)) {
    return {
      query: queryOn(option),
      ...(isPool(option) && { transaction: transactionOn(option) }),
      close: async () => {},
      description:
        isPool(option) && option.options
          ? describeOptions(option.options as PoolOptions)
          : "the database of the pool passed to adminx()",
    };
  }

  const options: PoolOptions =
    option === undefined ? databaseFromEnv() : typeof option === "string" ? { connectionString: option } : option;
  const pool = new Pool(options as ConstructorParameters<typeof Pool>[0]);
  // An idle client can lose its connection, for instance when Postgres restarts. Without a listener, that crashes
  // the process; the pool replaces the client on the next query.
  pool.on("error", (error) => logger.warn("Lost an idle database connection", error));
  let closed = false;
  return {
    query: queryOn(pool as PoolLike),
    transaction: transactionOn(pool as PoolLike),
    close: async () => {
      if (closed) return;
      closed = true;
      await pool.end();
    },
    description: describeOptions(options),
  };
};
