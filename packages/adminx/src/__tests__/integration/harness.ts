import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { Pool } from "pg";

import { adminx } from "@/adminx";
import type { AdminxConfig } from "@/config";

/** The Compose database from `pnpm db:up`. CI sets DATABASE_URL. */
export const databaseUrl = process.env.DATABASE_URL ?? "postgres://adminx:adminx@localhost:5433/adminx";

const quote = (name: string) => `"${name}"`;

type AppConfig = Pick<AdminxConfig, "entities"> & Partial<AdminxConfig>;

/**
 * A fresh Postgres schema, with a pool whose search_path is that schema. Tables land in the schema, so runs and files
 * never see each other's data. `close` drops it. `settings` are more settings for the pool's connections, such as
 * `-c TimeZone=UTC`.
 */
export const createSchema = async (settings = "") => {
  const schema = `it_${randomBytes(6).toString("hex")}`;
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  await admin.query(`CREATE SCHEMA ${quote(schema)}`);
  const options = `-c search_path=${schema} ${settings}`;
  const pool = new Pool({ connectionString: databaseUrl, options, max: 5 });
  return {
    schema,
    pool,
    close: async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${quote(schema)} CASCADE`);
      await admin.end();
    },
  };
};

/** AdminX in an Express app, on a pool that stays open when the app closes. */
export const serve = async (pool: Pool, config: AppConfig) => {
  const handler = adminx({ database: pool, logger: false, ...config });
  await handler.ready();

  const app = express();
  app.use(handler);
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const request = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as any) : undefined };
  };

  return {
    handler,
    get: (path: string) => request("GET", path),
    post: (path: string, body: unknown) => request("POST", path, body),
    patch: (path: string, body: unknown) => request("PATCH", path, body),
    delete: (path: string) => request("DELETE", path),
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await handler.close();
    },
  };
};

/** AdminX on a fresh schema, for one test file. */
export const startIntegrationApp = async (config: AppConfig) => {
  const { pool, schema, close } = await createSchema();
  const app = await serve(pool, config);
  return {
    ...app,
    pool,
    schema,
    close: async () => {
      await app.close();
      await close();
    },
  };
};
