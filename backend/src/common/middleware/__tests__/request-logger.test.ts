import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import express from "express";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { app } from "@/server";
import { requestLogger } from "../request-logger";

vi.mock("@/common/utils/db", () => ({ pool: { query: vi.fn() } }));

const listen = async (handler: express.Express) => {
  const server = handler.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return { server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

describe("X-Request-Id", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    ({ server, baseUrl } = await listen(app));
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("gives each response a new id", async () => {
    const first = (await fetch(`${baseUrl}/llms.txt`)).headers.get("x-request-id");
    const second = (await fetch(`${baseUrl}/llms.txt`)).headers.get("x-request-id");
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).not.toBe(second);
  });

  it("reuses an incoming id", async () => {
    const response = await fetch(`${baseUrl}/llms.txt`, { headers: { "X-Request-Id": "edge-7f3a.42" } });
    expect(response.headers.get("x-request-id")).toBe("edge-7f3a.42");
  });

  it("replaces an incoming id that isn't one", async () => {
    const response = await fetch(`${baseUrl}/llms.txt`, { headers: { "X-Request-Id": "a b" } });
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

type LogLine = {
  req: { id: string; method: string; url: string; headers: Record<string, string> };
  res: { statusCode: number; headers: Record<string, string> };
  responseTime: number;
  msg: string;
};

describe("the request log", () => {
  const lines: LogLine[] = [];
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(JSON.parse(chunk.toString()));
        callback();
      },
    });
    const logged = express();
    logged.use(requestLogger(pino(destination)));
    logged.get("/teapot", (_req, res) => {
      res.cookie("session", "secret").status(418).end();
    });
    ({ server, baseUrl } = await listen(logged));
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("has one line per request with the method, URL, status, response time and id, and no credentials", async () => {
    await fetch(`${baseUrl}/teapot?x=1`, {
      headers: { Authorization: "Bearer token", Cookie: "session=secret", "X-Request-Id": "req-1" },
    });
    await vi.waitFor(() => expect(lines).toHaveLength(1));

    const [line] = lines;
    expect(line.req).toMatchObject({ id: "req-1", method: "GET", url: "/teapot?x=1" });
    expect(line.res.statusCode).toBe(418);
    expect(line.responseTime).toBeTypeOf("number");
    expect(line.msg).toMatch(/^GET \/teapot\?x=1 418 \d+ms$/);
    expect(line.req.headers.authorization).toBe("[Redacted]");
    expect(line.req.headers.cookie).toBe("[Redacted]");
    expect(line.res.headers["set-cookie"]).toBe("[Redacted]");
    expect(JSON.stringify(line)).not.toContain("secret");
  });
});
