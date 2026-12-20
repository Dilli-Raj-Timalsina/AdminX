import { Pool } from "pg";

import { env } from "@/common/utils/envConfig";

// The pool connects lazily, on the first query.
export const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USERNAME,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
});
