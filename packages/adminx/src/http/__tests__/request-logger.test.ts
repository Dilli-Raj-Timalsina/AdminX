import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveConfig } from "@/config";
import { requestLogger } from "@/http/request-logger";
import type { Logger } from "@/logger";
import { createApp } from "@/server";
import { exampleEntities } from "../../__tests__/example-entities";
import { fakeDatabase, listen } from "../../__tests__/helpers";

const UUID = /^[0-9a-f-]{36}$/;

const servers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (servers.length) await servers.pop()?.();
});

const serve = async (app: express.Express) => {
  const listening = await listen(app);
  servers.push(listening.close);
  return listening.baseUrl;
};

const recorder = () => {
  const lines: Array<{ level: keyof Logger; message: string }> = [];
  const logger: Logger = {
    info: (message) => lines.push({ level: "info", message }),
    warn: (message) => lines.push({ level: "warn", message }),
    error: (message) => lines.push({ level: "error", message }),
  };
  return { lines, logger };
};

const standalone = (logger: Logger, requestLog?: boolean) =>
  createApp(
    resolveConfig({
      entities: exampleEntities,
      database: fakeDatabase(() => ({ rows: [] })),
      syncTables: false,
      logger,
      server: { requestLog },
    }),
  ).app;

describe("X-Request-Id", () => {
  it("gives each response of the standalone server a new id", async () => {
    const baseUrl = await serve(standalone(recorder().logger));
    const first = (await fetch(`${baseUrl}/llms.txt`)).headers.get("x-request-id");
    const second = (await fetch(`${baseUrl}/llms.txt`)).headers.get("x-request-id");
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(first).not.toBe(second);
  });

  it("reuses an incoming id", async () => {
    const baseUrl = await serve(standalone(recorder().logger));
    const response = await fetch(`${baseUrl}/llms.txt`, { headers: { "X-Request-Id": "edge-7f3a.42" } });
    expect(response.headers.get("x-request-id")).toBe("edge-7f3a.42");
  });

  it("replaces an incoming id that isn't one", async () => {
    const baseUrl = await serve(standalone(recorder().logger));
    const response = await fetch(`${baseUrl}/llms.txt`, { headers: { "X-Request-Id": "a b" } });
    expect(response.headers.get("x-request-id")).toMatch(UUID);
  });
});

describe("the request log", () => {
  it("has one line per request with the method, URL, status, response time and id, and no credentials", async () => {
    const { lines, logger } = recorder();
    const app = express();
    app.use(requestLogger(logger));
    app.get("/teapot", (_req, res) => {
      res.cookie("session", "secret").status(418).end();
    });
    const baseUrl = await serve(app);

    await fetch(`${baseUrl}/teapot?x=1`, {
      headers: { Authorization: "Bearer token", Cookie: "session=secret", "X-Request-Id": "req-1" },
    });
    await vi.waitFor(() => expect(lines).toHaveLength(1));

    expect(lines[0].level).toBe("info");
    expect(lines[0].message).toMatch(/^GET \/teapot\?x=1 418 \d+ms req-1$/);
    expect(JSON.stringify(lines)).not.toMatch(/secret|Bearer/);
  });

  it("logs server errors as errors", async () => {
    const { lines, logger } = recorder();
    const app = express();
    app.use(requestLogger(logger));
    app.get("/broken", (_req, res) => {
      res.status(503).end();
    });
    const baseUrl = await serve(app);

    await fetch(`${baseUrl}/broken`);
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(lines[0]).toMatchObject({ level: "error", message: expect.stringMatching(/^GET \/broken 503 \d+ms /) });
  });

  it("is on in the standalone server, and server.requestLog: false turns it off", async () => {
    const on = recorder();
    await fetch(`${await serve(standalone(on.logger))}/llms.txt`);
    await vi.waitFor(() =>
      expect(on.lines.map((line) => line.message)).toContainEqual(expect.stringMatching(/^GET \/llms\.txt 200 /)),
    );

    const off = recorder();
    const response = await fetch(`${await serve(standalone(off.logger, false))}/llms.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBeNull();
    expect(off.lines.filter((line) => line.message.startsWith("GET "))).toEqual([]);
  });
});
