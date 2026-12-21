// Starts the built playground on a fresh Postgres schema. Playwright runs it as its web server.
// The server creates its tables in the schema, because the connection's search_path points at it.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://adminx:adminx@localhost:5433/adminx";
const schema = "adminx_e2e";
const port = process.env.E2E_PORT ?? "4010";

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
try {
  await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${schema}"`);
} finally {
  await pool.end();
}

const url = new URL(databaseUrl);
url.searchParams.set("options", `-c search_path=${schema}`);

const playground = fileURLToPath(new URL("../../playground", import.meta.url));
const child = spawn("pnpm", ["exec", "adminx", "start"], {
  cwd: playground,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, DATABASE_URL: url.toString(), PORT: port, HOST: "localhost" },
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 1));
