import express from "express";
import helmet from "helmet";
import { afterEach, describe, expect, it } from "vitest";

import { adminx } from "@/adminx";
import { type AdminxConfig, resolveConfig } from "@/config";
import { adminSecurityHeaders, contentSecurityPolicy } from "@/http/security-headers";
import { createApp } from "@/server";
import { exampleEntities } from "../../__tests__/example-entities";
import { fakeDatabase, listen } from "../../__tests__/helpers";

const DEFAULT_POLICY =
  "default-src 'self'; base-uri 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; " +
  "img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'";

const base: AdminxConfig = {
  entities: exampleEntities,
  database: fakeDatabase(() => ({ rows: [] })),
  syncTables: false,
  logger: false,
};

const servers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (servers.length) await servers.pop()?.();
});

const serve = async (app: express.Express) => {
  const listening = await listen(app);
  servers.push(listening.close);
  return listening.baseUrl;
};

/** An app that mounts AdminX, optionally after middleware of its own. */
const mount = (config: Partial<AdminxConfig> = {}, before?: express.RequestHandler) => {
  const app = express();
  if (before) app.use(before);
  app.use("/backoffice", adminx({ ...base, ...config }));
  return serve(app);
};

// The page itself, a route of the app, and the config it loads: every response the panel gets.
const ADMIN_URLS = ["/backoffice/admin/", "/backoffice/admin/books/list", "/backoffice/admin/config.json"];

describe("the admin panel's Content Security Policy", () => {
  it("allows only the panel's own files and server, and no framing", () => {
    expect(contentSecurityPolicy()).toBe(DEFAULT_POLICY);
  });

  it("adds sources to the directives they name", () => {
    expect(contentSecurityPolicy({ "img-src": ["https://cdn.example.com", "data:"] })).toContain(
      "img-src 'self' data: https://cdn.example.com;",
    );
  });

  it("drops 'none' when a directive gets sources", () => {
    expect(contentSecurityPolicy({ "frame-ancestors": ["https://app.example.com"] })).toContain(
      "frame-ancestors https://app.example.com;",
    );
    expect(contentSecurityPolicy({ "frame-ancestors": [] })).toContain("frame-ancestors 'none';");
  });

  it("starts a new fetch directive from 'self', and takes other directives as given", () => {
    const policy = contentSecurityPolicy({
      "font-src": ["https://fonts.gstatic.com"],
      "upgrade-insecure-requests": [],
      "report-to": ["csp"],
    });
    expect(policy).toMatch(
      /; font-src 'self' https:\/\/fonts\.gstatic\.com; upgrade-insecure-requests; report-to csp$/,
    );
  });

  it("refuses directives and sources that would change the header's meaning", () => {
    expect(() => contentSecurityPolicy({ "img-src; script-src": ["*"] })).toThrow(
      'admin.contentSecurityPolicy has a directive "img-src; script-src"',
    );
    expect(() => contentSecurityPolicy({ "img-src": ["https://a.example; script-src *"] })).toThrow(
      'gives img-src the source "https://a.example; script-src *"',
    );
    expect(() => contentSecurityPolicy({ "img-src": ["https://a.example\r\nSet-Cookie: x=1"] })).toThrow(
      "isn't one source",
    );
    expect(() => contentSecurityPolicy({ "img-src": "https://a.example" as unknown as string[] })).toThrow(
      "give it a list of sources",
    );
    // Checked when AdminX starts, not on the first request.
    expect(() => adminx({ ...base, admin: { contentSecurityPolicy: { "img-src": ["a b"] } } })).toThrow(
      "admin.contentSecurityPolicy",
    );
  });

  it("leaves out X-Frame-Options only when other sites may frame the panel", () => {
    expect(adminSecurityHeaders()).toHaveProperty("X-Frame-Options", "DENY");
    expect(adminSecurityHeaders(false)).toHaveProperty("X-Frame-Options", "DENY");
    expect(adminSecurityHeaders({ "frame-ancestors": ["https://app.example.com"] })).not.toHaveProperty(
      "X-Frame-Options",
    );
  });
});

describe("security headers on admin panel responses", () => {
  it.each(ADMIN_URLS)("sends them with %s, in an app with no security middleware", async (path) => {
    const url = await mount();
    const response = await fetch(`${url}${path}`);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-security-policy": DEFAULT_POLICY,
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      "permissions-policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
  });

  it("replaces the policy the app set before, and only on the panel", async () => {
    const url = await mount({}, helmet());
    const panel = await fetch(`${url}/backoffice/admin/`);
    expect(panel.headers.get("content-security-policy")).toBe(DEFAULT_POLICY);
    expect(panel.headers.get("referrer-policy")).toBe("same-origin");

    const api = await fetch(`${url}/backoffice/api/books`);
    expect(api.headers.get("content-security-policy")).not.toBe(DEFAULT_POLICY);
    expect(api.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("sends the app's extra sources, or no policy when it's turned off", async () => {
    const extended = await mount({ admin: { contentSecurityPolicy: { "img-src": ["https://cdn.example.com"] } } });
    const policy = (await fetch(`${extended}/backoffice/admin/`)).headers.get("content-security-policy");
    expect(policy).toContain("img-src 'self' data: https://cdn.example.com;");

    const off = await mount({ admin: { contentSecurityPolicy: false } });
    const response = await fetch(`${off}/backoffice/admin/`);
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("sends the panel's policy from the standalone server, which sets helmet's on everything else", async () => {
    const { app } = createApp(resolveConfig(base));
    const url = await serve(app);
    expect((await fetch(`${url}/admin/`)).headers.get("content-security-policy")).toBe(DEFAULT_POLICY);
    expect((await fetch(`${url}/health-check`)).headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});

describe("security headers on the API docs", () => {
  const DOCS_POLICY = DEFAULT_POLICY.replace(" 'unsafe-inline'", "");
  const DOCS_URLS = [
    "/api-docs/",
    "/api-docs/swagger-ui-bundle.js",
    "/api-docs/swagger-ui.css",
    "/api-docs/openapi.json",
  ];

  it.each(DOCS_URLS)("sends them with %s, in an app with no security middleware", async (path) => {
    const url = await mount();
    const response = await fetch(`${url}/backoffice${path}`);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-security-policy": DOCS_POLICY,
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      "permissions-policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
  });

  it("sends the app's extra sources, or no policy when it's turned off, apart from the panel's", async () => {
    const extended = await mount({
      docs: { contentSecurityPolicy: { "frame-ancestors": ["https://portal.example.com"] } },
    });
    const docs = await fetch(`${extended}/backoffice/api-docs/`);
    expect(docs.headers.get("content-security-policy")).toContain("frame-ancestors https://portal.example.com;");
    expect(docs.headers.get("x-frame-options")).toBeNull();
    const panel = await fetch(`${extended}/backoffice/admin/`);
    expect(panel.headers.get("content-security-policy")).toBe(DEFAULT_POLICY);

    const off = await mount({ docs: { contentSecurityPolicy: false } });
    const response = await fetch(`${off}/backoffice/api-docs/`);
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("names its own option when a source is invalid", () => {
    expect(() => adminx({ ...base, docs: { contentSecurityPolicy: { "img-src": ["a b"] } } })).toThrow(
      "docs.contentSecurityPolicy gives img-src",
    );
  });

  it("sends the docs' policy from the standalone server, in place of helmet's", async () => {
    const { app } = createApp(resolveConfig(base));
    const url = await serve(app);
    expect((await fetch(`${url}/api-docs/`)).headers.get("content-security-policy")).toBe(DOCS_POLICY);
  });
});
