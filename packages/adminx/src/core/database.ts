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

export interface Database {
  query<Row = Record<string, any>>(text: string, values?: unknown[]): Promise<{ rows: Row[] }>;
  /** Closes the pool if AdminX created it. */
  close(): Promise<void>;
  /** Where it connects, without the password, for messages: "localhost:5432/app". */
  readonly description: string;
}

const DATE_OID = types.builtins.DATE;

/**
 * A DATE is a calendar day, not an instant. node-postgres would turn it into a Date at the server's local midnight,
 * which serializes as the previous day in time zones ahead of UTC. Return the YYYY-MM-DD text instead. Set on each
 * query rather than globally, so the app's own queries and pools are left alone.
 */
export const queryTypes = {
  getTypeParser: (oid: number, format?: any) =>
    oid === DATE_OID ? (value: string) => value : types.getTypeParser(oid, format),
};

const isQueryable = (option: DatabaseOption): option is Queryable =>
  typeof option === "object" && option !== null && typeof (option as Queryable).query === "function";

const describeOptions = (options: PoolOptions): string => {
  if (options.connectionString) {
    try {
      const url = new URL(options.connectionString);
      return `${url.hostname}${url.port ? `:${url.port}` : ""}${url.pathname}`;
    } catch {
      return "the database in the connection string";
    }
  }
  return `${options.host ?? "localhost"}:${options.port ?? 5432}/${options.database ?? ""}`;
};

const MISSING_DATABASE =
  "AdminX needs a Postgres database. Set DATABASE_URL, such as postgres://user:password@localhost:5432/app, or pass `database` to adminx().";

/** The default: DATABASE_URL, or node-postgres's own PGHOST, PGDATABASE and other PG* variables. */
const databaseFromEnv = (): PoolOptions => {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL };
  if (process.env.PGHOST || process.env.PGDATABASE) return {};
  throw new Error(MISSING_DATABASE);
};

/** Connect to the database lazily: the pool opens connections on the first query. */
export const createDatabase = (option: DatabaseOption | undefined, logger: Logger): Database => {
  if (option !== undefined && isQueryable(option)) {
    return {
      query: (text, values) => option.query({ text, values, types: queryTypes }),
      close: async () => {},
      description: "the database of the pool passed to adminx()",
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
    query: (text, values) => pool.query({ text, values, types: queryTypes } as any),
    close: async () => {
      if (closed) return;
      closed = true;
      await pool.end();
    },
    description: describeOptions(options),
  };
};
