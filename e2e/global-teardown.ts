import { Pool } from "pg";

import { databaseUrl, schema } from "./env";

export default async function globalTeardown() {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await pool.end();
  }
}
