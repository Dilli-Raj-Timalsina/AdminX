import http from "node:http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { fakeDatabase, listen } from "@/__tests__/helpers";
import { adminx } from "@/adminx";
import type { AdminxConfig } from "@/config";

let close: (() => Promise<unknown>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

const handler = (config: Partial<AdminxConfig> = {}) =>
  adminx({
    entities: exampleEntities,
    database: fakeDatabase(vi.fn()),
    syncTables: false,
    logger: false,
    admin: false,
    ...config,
  });

/** Where the docs send `target`, both as the header has it and as a browser on shop.example follows it. */
const redirectOf = async (mount: (app: express.Express) => unknown, target: string) => {
  const app = express();
  mount(app);
  const listening = await listen(app);
  close = listening.close;
  // fetch would tidy the request target up, so it's sent as it is.
  const { status, location } = await new Promise<{ status?: number; location?: string }>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: new URL(listening.baseUrl).port, path: target }, (res) => {
        res.resume();
        resolve({ status: res.statusCode, location: res.headers.location });
      })
      .on("error", reject);
  });
  const page = target.startsWith("/") ? `https://shop.example${target}` : "https://shop.example/api-docs";
  return { status, location, lands: location === undefined ? undefined : new URL(location, page).href };
};

describe("the docs page without its trailing slash", () => {
  it.each([
    ["at the root", "", {}, "/api-docs", "https://shop.example/api-docs/"],
    ["under a path", "/backoffice", {}, "/backoffice/api-docs", "https://shop.example/backoffice/api-docs/"],
    ["under a parameter", "/:tenant", {}, "/acme/api-docs", "https://shop.example/acme/api-docs/"],
    ["with a docs path of its own", "", { docs: { path: "/help/api" } }, "/help/api", "https://shop.example/help/api/"],
    ["with a query", "", {}, "/api-docs?url=//a.example/?b", "https://shop.example/api-docs/?url=//a.example/?b"],
  ])("redirects to the page: %s", async (_name, path, config, target, lands) => {
    const redirect = await redirectOf((app) => app.use(path || "/", handler(config)), target);
    expect(redirect).toMatchObject({ status: 301, lands });
  });

  // Each of these paths starts with what a browser reads as another host.
  const mergeSlashes: express.RequestHandler = (req, _res, next) => {
    req.url = req.url.replace(/^\/+/, "/");
    next();
  };
  it.each<[string, (app: express.Express) => unknown, string]>([
    [
      "an app that merges slashes",
      (app) => app.use(mergeSlashes).use("/:tenant", handler()),
      "//evil.example/api-docs",
    ],
    [
      "a mount path that matches any prefix",
      (app) => app.use(/^\/.*\/backoffice/, handler()),
      "//evil.example/backoffice/api-docs",
    ],
    ["a backslash", (app) => app.use("/:tenant", handler()), "/\\evil.example/api-docs"],
    ["a whole URL as the request target", (app) => app.use(handler()), "http://evil.example/api-docs"],
  ])("never redirects to another site: %s", async (_name, mount, target) => {
    const { status, location, lands } = await redirectOf(mount, target);
    expect(status).toBe(301);
    expect(location).toBe("api-docs/");
    expect(new URL(lands ?? "").host).toBe("shop.example");
  });
});
