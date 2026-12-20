import { Pool, types } from "pg";

import { env } from "@/common/utils/envConfig";

// A DATE is a calendar day, not an instant. node-postgres would turn it into a Date at the server's local midnight,
// which serializes as the previous day in time zones ahead of UTC. Return the YYYY-MM-DD text instead.
types.setTypeParser(types.builtins.DATE, (value: string) => value);

// The pool connects lazily, on the first query.
export const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USERNAME,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
});
