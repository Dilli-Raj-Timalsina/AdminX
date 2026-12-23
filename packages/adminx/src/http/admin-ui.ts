import { readFileSync } from "node:fs";
import { join } from "node:path";
import express, { type Request, type Router } from "express";

import { adminUiDir } from "@/assets";
import type { IEntity } from "@/entities";
import { VERSION } from "@/version";

/** Where each part of AdminX is served, relative to where it's mounted; null when turned off. */
export type ServedPaths = {
  api: string;
  docs: string | null;
  admin: string | null;
  mcp: string | null;
  health: string | null;
  llmsTxt: string | null;
};

/** What the admin panel loads from config.json when it starts. */
export type AdminUiConfig = {
  title: string;
  version: string;
  /** Absolute paths on this host, including the path AdminX is mounted at. */
  paths: ServedPaths;
  /** The entities, as JSON: functions such as saveOptions.validate are left out, and run on the server. */
  entities: IEntity[];
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const NOT_BUILT = `<!doctype html>
<meta charset="utf-8" />
<title>Admin panel not built</title>
<p>The AdminX admin panel hasn't been built. In the AdminX repository, run <code>pnpm --filter @adminx/admin-ui build</code>, or start it with <code>pnpm dev</code>.</p>
`;

export const createAdminRouter = ({
  adminPath,
  title,
  entities,
  paths,
  headers,
}: {
  adminPath: string;
  title: string;
  entities: IEntity[];
  paths: ServedPaths;
  /** Security headers for every response, from adminSecurityHeaders. */
  headers: Record<string, string>;
}): Router => {
  const router = express.Router();
  const entitiesJson: IEntity[] = JSON.parse(JSON.stringify(entities));

  // Set on every response, the page, its files and config.json, replacing what the app may have set before.
  router.use((_req, res, next) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    next();
  });

  // The path AdminX is mounted at, such as "" or "/backoffice".
  const mountPath = (req: Request) =>
    req.baseUrl.endsWith(adminPath) ? req.baseUrl.slice(0, req.baseUrl.length - adminPath.length) : "";
  const prefix = (mount: string, path: string | null) => (path === null ? null : `${mount}${path}`);

  router.get("/config.json", (req, res) => {
    const mount = mountPath(req);
    const config: AdminUiConfig = {
      title,
      version: VERSION,
      paths: {
        api: `${mount}${paths.api}`,
        docs: prefix(mount, paths.docs),
        admin: prefix(mount, paths.admin),
        mcp: prefix(mount, paths.mcp),
        health: prefix(mount, paths.health),
        llmsTxt: prefix(mount, paths.llmsTxt),
      },
      entities: entitiesJson,
    };
    res.setHeader("Cache-Control", "no-cache");
    res.json(config);
  });

  const dir = adminUiDir();
  if (!dir) {
    router.use((_req, res) => {
      res.status(503).type("html").send(NOT_BUILT);
    });
    return router;
  }

  const indexHtml = readFileSync(join(dir, "index.html"), "utf8");
  // File names in assets/ carry a hash of their content, so they can be cached for good.
  router.use("/assets", express.static(join(dir, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
  router.use(express.static(dir, { index: false, maxAge: "1h" }));

  // Every other page is a route of the app: send index.html, with a base URL so its relative links resolve from
  // any depth, such as /admin/books/list.
  router.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const html = indexHtml.replace("<head>", `<head>\n    <base href="${escapeHtml(`${req.baseUrl}/`)}" />`);
    res.type("html").setHeader("Cache-Control", "no-cache").send(html);
  });

  return router;
};
