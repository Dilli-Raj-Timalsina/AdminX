import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

import { adminx } from "@/adminx";
import type { AdminxConfig } from "@/config";
import { exampleEntities } from "./example-entities";

type Query = (text: string, values: unknown[]) => unknown;

/** A database whose queries go to `query(text, values)`, as node-postgres's pool.query would get them. */
export const fakeDatabase = (query: Query) => ({
  query: async (config: { text: string; values?: unknown[] }) => (await query(config.text, config.values ?? [])) as any,
});

/** An Express app with AdminX mounted, serving the example entities from a fake database. */
export const createTestApp = (query: Query, config: Partial<AdminxConfig> = {}) => {
  const handler = adminx({
    entities: exampleEntities,
    database: fakeDatabase(query),
    syncTables: false,
    logger: false,
    ...config,
  });
  const app = express();
  app.use(handler);
  return { app, handler };
};

/** Listen on a free port on 127.0.0.1. */
export const listen = async (app: express.Express) => {
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, baseUrl, close: () => new Promise((resolve) => server.close(resolve)) };
};
