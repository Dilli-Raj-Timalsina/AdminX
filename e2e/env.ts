/** The Compose database from `pnpm db:up`. CI sets DATABASE_URL. */
export const databaseUrl = process.env.DATABASE_URL ?? "postgres://adminx:adminx@localhost:5433/adminx";

/** The Postgres schema the tests use, so they never touch the tables of `pnpm dev`. */
export const schema = "adminx_e2e";

/** Not 8080, so a running `pnpm dev` is never mistaken for the server under test. */
export const port = Number(process.env.E2E_PORT ?? 4010);
