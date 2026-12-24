import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import express, { type Request, type Router } from "express";

import { swaggerUiDir } from "@/assets";
import { setHeaders } from "@/http/security-headers";
import { type OpenApiDocument, documentAt } from "./document";

/** The Swagger UI files a docs page needs, from swagger-ui-dist. */
export const SWAGGER_UI_FILES = ["swagger-ui.css", "swagger-ui-bundle.js", "favicon-32x32.png"] as const;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The docs page. It has no inline scripts, so it works under a strict Content Security Policy. */
export const docsPageHtml = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="swagger-ui.css" />
    <link rel="icon" type="image/png" href="favicon-32x32.png" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="swagger-ui-bundle.js"></script>
    <script src="swagger-initializer.js"></script>
  </body>
</html>
`;

/**
 * The script that starts Swagger UI, either loading the document from `openapi.json` next to the page, or, for docs
 * written to disk, with the document inlined so the page also works opened from a file.
 */
export const swaggerInitializer = (spec?: OpenApiDocument) => {
  const source = spec ? `spec: ${JSON.stringify(spec)}` : `url: "openapi.json"`;
  return `window.ui = SwaggerUIBundle({
  ${source},
  dom_id: "#swagger-ui",
  deepLinking: true,
  presets: [SwaggerUIBundle.presets.apis],
  layout: "BaseLayout",
});
`;
};

/** The path AdminX is mounted at: the router's base URL without the docs path, such as "" or "/backoffice". */
const mountPath = (req: Request, docsPath: string) =>
  req.baseUrl.endsWith(docsPath) ? req.baseUrl.slice(0, req.baseUrl.length - docsPath.length) : "";

/**
 * Swagger UI and the OpenAPI document, mounted at `docsPath`: the page at docsPath/, the document at
 * docsPath/openapi.json (and docsPath/swagger.json, its old name).
 */
export const createDocsRouter = (
  document: OpenApiDocument,
  {
    docsPath,
    title,
    headers,
  }: {
    docsPath: string;
    title: string;
    /** Security headers for every response, from docsSecurityHeaders. */
    headers: Record<string, string>;
  },
) => {
  const router: Router = express.Router();
  // The page, its files and the document, replacing what the app may have set before.
  router.use(setHeaders(headers));

  const assets = swaggerUiDir();
  const page = docsPageHtml(title);

  const sendDocument: express.RequestHandler = (req, res) => {
    res.json(documentAt(document, mountPath(req, docsPath)));
  };
  router.get(["/openapi.json", "/swagger.json"], sendDocument);

  router.get("/swagger-initializer.js", (_req, res) => {
    res.type("application/javascript").send(swaggerInitializer());
  });

  router.get("/", (req, res) => {
    // Relative links on the page need the trailing slash: /api-docs → /api-docs/. The redirect is relative too, and
    // doesn't repeat the request's path: one that starts with "//evil.example" would lead to that site.
    const [pathname, ...query] = req.originalUrl.split("?");
    if (!pathname.endsWith("/")) {
      return res.redirect(301, `${posix.basename(docsPath)}/${query.length ? `?${query.join("?")}` : ""}`);
    }
    res.type("html").setHeader("Cache-Control", "no-cache").send(page);
  });

  if (assets) {
    for (const file of SWAGGER_UI_FILES) {
      const content = readFileSync(join(assets, file));
      router.get(`/${file}`, (_req, res) => {
        res.type(file).setHeader("Cache-Control", "public, max-age=86400").send(content);
      });
    }
  }

  return router;
};
