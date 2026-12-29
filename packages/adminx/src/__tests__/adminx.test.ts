import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { adminx } from "@/adminx";
import { parseByteSize, resolveConfig } from "@/config";
import { createApp } from "@/server";
import { exampleEntities } from "./example-entities";
import { fakeDatabase, listen } from "./helpers";

const query = vi.fn();
const database = fakeDatabase((text, values) => query(text, values));
const base = { entities: exampleEntities, database, logger: false as const };

/** Answers like an empty database: no rows, and a count of 0. */
const emptyDatabase = (text: string) => Promise.resolve({ rows: /count\(\*\)/i.test(text) ? [{ total: "0" }] : [] });

const servers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  query.mockReset();
  while (servers.length) await servers.pop()?.();
});

const serve = async (app: express.Express) => {
  const listening = await listen(app);
  servers.push(listening.close);
  return listening.baseUrl;
};

describe("adminx() in an Express app", () => {
  it("serves the API under the path it's mounted at, and leaves the app's other routes alone", async () => {
    query.mockImplementation(emptyDatabase);
    const app = express();
    app.use("/backoffice", adminx({ ...base, syncTables: false }));
    app.get("/api/own", (_req, res) => res.json({ own: true }));
    app.use((_req, res) => res.status(404).send("app 404"));
    const url = await serve(app);

    const list = await fetch(`${url}/backoffice/api/users`);
    expect(list.status).toBe(200);
    expect(((await list.json()) as any).responseObject.rows).toEqual([]);

    // Unknown paths under AdminX's API get its JSON 404; everything else falls through to the app.
    const unknown = await fetch(`${url}/backoffice/api/nope`);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as any).message).toBe("Route not found: GET /backoffice/api/nope");
    expect(await (await fetch(`${url}/api/own`)).json()).toEqual({ own: true });
    expect(await (await fetch(`${url}/somewhere-else`)).text()).toBe("app 404");
  });

  it("creates the tables before the first request, once", async () => {
    query.mockImplementation(emptyDatabase);
    const app = express();
    app.use(adminx(base));
    const url = await serve(app);

    await fetch(`${url}/api/books`);
    await fetch(`${url}/api/books`);
    const ddl = query.mock.calls.filter(([text]) => String(text).startsWith("CREATE TABLE"));
    expect(ddl.map(([text]) => String(text).split(" (")[0])).toEqual([
      'CREATE TABLE IF NOT EXISTS "users"',
      'CREATE TABLE IF NOT EXISTS "posts"',
      'CREATE TABLE IF NOT EXISTS "insights"',
      'CREATE TABLE IF NOT EXISTS "books"',
    ]);
  });

  it("answers 503 while the database is down, and tries again on the next request", async () => {
    query.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    const app = express();
    app.use(adminx(base));
    const url = await serve(app);

    const down = await fetch(`${url}/api/users`);
    expect(down.status).toBe(503);
    expect(((await down.json()) as any).message).toMatch(/database isn't available/);

    query.mockImplementation(emptyDatabase);
    expect((await fetch(`${url}/api/users`)).status).toBe(200);
  });

  it("reports ready() failures with where it tried to connect", async () => {
    query.mockRejectedValue(new Error("password authentication failed"));
    const handler = adminx(base);
    await expect(handler.ready()).rejects.toThrow(
      "Could not prepare the database tables on the database of the pool passed to adminx(): password authentication failed",
    );
  });

  it("serves the OpenAPI document with the mount path as its server", async () => {
    const app = express();
    app.use("/backoffice", adminx({ ...base, syncTables: false, docs: { title: "Shop API", version: "2.1.0" } }));
    const url = await serve(app);

    const document = (await (await fetch(`${url}/backoffice/api-docs/openapi.json`)).json()) as any;
    expect(document.info).toMatchObject({ title: "Shop API", version: "2.1.0" });
    expect(document.servers).toEqual([{ url: "/backoffice" }]);
    expect(Object.keys(document.paths)).toContain("/api/users/{id}");

    // The page needs its trailing slash, so its relative links resolve.
    const page = await fetch(`${url}/backoffice/api-docs`, { redirect: "manual" });
    expect(page.status).toBe(301);
    expect(new URL(page.headers.get("location") ?? "", page.url).pathname).toBe("/backoffice/api-docs/");
    const html = await (await fetch(`${url}/backoffice/api-docs/`)).text();
    expect(html).toContain("<title>Shop API</title>");
    expect(html).not.toMatch(/<script>(?!<\/script>)/);
  });

  it("gives the admin panel its entities and the paths of each part", async () => {
    const app = express();
    app.use("/backoffice", adminx({ ...base, syncTables: false, admin: { title: "Shop" }, mcp: false }));
    const url = await serve(app);

    const config = (await (await fetch(`${url}/backoffice/admin/config.json`)).json()) as any;
    expect(config.title).toBe("Shop");
    expect(config.paths).toEqual({
      api: "/backoffice/api",
      docs: "/backoffice/api-docs",
      admin: "/backoffice/admin",
      mcp: null,
      health: "/backoffice/health-check",
      llmsTxt: "/backoffice/llms.txt",
    });
    expect(config.entities.map((entity: any) => entity.dbConfig.tableName)).toEqual([
      "users",
      "posts",
      "insights",
      "books",
    ]);
    // Functions stay on the server.
    const name = config.entities[0].fields.find((field: any) => field.key === "name");
    expect(name.saveOptions).toEqual({ trim: true });
  });

  it("leaves out the parts that are turned off", async () => {
    const app = express();
    app.use(
      adminx({ ...base, syncTables: false, docs: false, admin: false, mcp: false, health: false, llmsTxt: false }),
    );
    app.use((_req, res) => res.status(404).send("app 404"));
    const url = await serve(app);
    for (const path of ["/api-docs/openapi.json", "/admin/config.json", "/mcp", "/health-check", "/llms.txt"]) {
      expect(await (await fetch(`${url}${path}`)).text()).toBe("app 404");
    }
  });

  it("checks the MCP endpoint's host before it waits for the database", async () => {
    query.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const app = express();
    app.use(adminx(base));
    const url = await serve(app);

    // A browser page on another site is refused without starting table sync, even while the database is down.
    const foreign = await fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(foreign.status).toBe(403);
    expect(query).not.toHaveBeenCalled();

    // An allowed request waits for the tables, and gets the 503 the API gives.
    const local = await fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(local.status).toBe(503);
  });

  it("applies api.bodyLimit to MCP requests as well as to the API", async () => {
    const app = express();
    app.use(adminx({ ...base, syncTables: false, api: { bodyLimit: "1kb" } }));
    const url = await serve(app);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { padding: "x".repeat(2048) } });
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };

    expect((await fetch(`${url}/api/users`, { method: "POST", headers, body })).status).toBe(413);
    expect((await fetch(`${url}/mcp`, { method: "POST", headers, body })).status).toBe(413);
  });

  it("reads body limits as body-parser does", () => {
    expect(parseByteSize("100kb")).toBe(102_400);
    expect(parseByteSize("1.5 MB")).toBe(1_572_864);
    expect(parseByteSize("512")).toBe(512);
    expect(parseByteSize(2048)).toBe(2048);
    for (const bad of ["lots", "", "-1kb", 0]) expect(() => parseByteSize(bad)).toThrow("api.bodyLimit");
    expect(() => adminx({ ...base, api: { bodyLimit: "10 megs" } })).toThrow('api.bodyLimit "10 megs"');
    expect(() => adminx({ ...base, api: { importLimit: "10 megs" } })).toThrow('api.importLimit "10 megs"');
  });

  it("refuses paths that would clash or hide the app's routes", () => {
    expect(() => adminx({ ...base, admin: { path: "/api" } })).toThrow('the api and admin paths are both "/api"');
    expect(() => adminx({ ...base, docs: { path: "docs" } })).toThrow('must start with "/"');
    expect(() => adminx({ ...base, entities: undefined as any })).toThrow("needs an `entities` array");
  });
});

describe("the standalone server", () => {
  it("sends / to the admin panel and sets security headers, without CORS unless asked", async () => {
    const { app } = createApp(resolveConfig({ ...base, syncTables: false }));
    const url = await serve(app);

    const home = await fetch(`${url}/`, { redirect: "manual" });
    expect(home.status).toBe(302);
    expect(home.headers.get("location")).toBe("/admin");

    const response = await fetch(`${url}/health-check`, { headers: { origin: "https://elsewhere.example" } });
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("allows the origins it's configured with", async () => {
    const { app } = createApp(resolveConfig({ ...base, syncTables: false, server: { cors: ["https://app.example"] } }));
    const url = await serve(app);
    const response = await fetch(`${url}/health-check`, { headers: { origin: "https://app.example" } });
    expect(response.headers.get("access-control-allow-origin")).toBe("https://app.example");
  });

  it("rate limits every route, MCP included, with the standard RateLimit headers only", async () => {
    query.mockImplementation(emptyDatabase);
    const server = { rateLimit: { windowMs: 60_000, limit: 2 } };
    const { app } = createApp(resolveConfig({ ...base, syncTables: false, server }));
    const url = await serve(app);

    const first = await fetch(`${url}/api/users`);
    expect(first.status).toBe(200);
    expect(first.headers.get("ratelimit-limit")).toBe("2");
    expect(first.headers.get("ratelimit-remaining")).toBe("1");
    expect(first.headers.get("ratelimit-policy")).toBe("2;w=60");
    expect(first.headers.get("x-ratelimit-limit")).toBeNull();

    await fetch(`${url}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });

    const limited = await fetch(`${url}/health-check`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(await limited.json()).toEqual({
      success: false,
      message: "Too many requests, please try again later.",
      responseObject: null,
      statusCode: 429,
    });
  });

  it("doesn't rate limit with server.rateLimit: false, or when mounted in an app", async () => {
    query.mockImplementation(emptyDatabase);
    const { app } = createApp(resolveConfig({ ...base, syncTables: false, server: { rateLimit: false } }));
    const mounted = express().use(adminx({ ...base, syncTables: false }));
    for (const url of [await serve(app), await serve(mounted)]) {
      const response = await fetch(`${url}/api/users`);
      expect(response.status).toBe(200);
      expect(response.headers.get("ratelimit-limit")).toBeNull();
    }
  });
});
