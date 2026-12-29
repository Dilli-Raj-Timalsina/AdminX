import type { IncomingMessage, ServerResponse } from "node:http";
import express, { type RequestHandler } from "express";
import { StatusCodes } from "http-status-codes";

import { type AdminxConfig, type ResolvedConfig, resolveConfig } from "@/config";
import { CrudService } from "@/core/crud-service";
import { createDatabase, reasonOf } from "@/core/database";
import { ServiceResponse } from "@/core/service-response";
import { syncEntityTables } from "@/core/sync-tables";
import { type IEntity, findEntityWarnings } from "@/entities";
import { type ServedPaths, createAdminRouter } from "@/http/admin-ui";
import { createCrudRouter } from "@/http/crud-routes";
import { jsonErrorHandler, notFound } from "@/http/error-handler";
import { healthCheck } from "@/http/health";
import { handleServiceResponse } from "@/http/http-handler";
import { createMcpRouter } from "@/mcp/handler";
import { createDocsRouter } from "@/openapi/docs-ui";
import { type OpenApiDocument, generateOpenApiDocument } from "@/openapi/document";
import { createLlmsTxtRouter } from "@/openapi/llms-txt";

/**
 * Express middleware that serves everything AdminX generates. Mount it in any Express 4 or 5 app with `app.use()`,
 * at the root or under a path such as "/backoffice".
 */
export interface AdminxHandler {
  (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void): void;
  /**
   * Creates any missing tables and indexes, once. Requests wait for it anyway; await it at startup to find out right
   * away when the database can't be reached. If it fails, the next request tries again.
   */
  ready(): Promise<void>;
  /** Ends open MCP streams and closes the database pool AdminX opened. A pool you passed in stays open. */
  close(): Promise<void>;
  /** The entities served, with defaults filled in. */
  readonly entities: IEntity[];
  /** The OpenAPI document of the REST API. */
  readonly openapi: OpenApiDocument;
  /** Where each part is served, relative to where the handler is mounted; null when turned off. */
  readonly paths: ServedPaths;
}

/**
 * Generate a REST API, API docs, an admin panel and MCP tools from entity definitions.
 *
 * @example
 * const app = express();
 * app.use(adminx({ entities: [products], database: process.env.DATABASE_URL }));
 * app.listen(3000); // /api/products, /api-docs, /admin, /mcp
 */
export function adminx(config: AdminxConfig): AdminxHandler {
  return createHandler(resolveConfig(config));
}

export function createHandler(options: ResolvedConfig): AdminxHandler {
  const { entities, logger, paths } = options;
  for (const warning of findEntityWarnings(entities)) logger.warn(warning);
  const db = createDatabase(options.database, logger);
  const crudService = new CrudService(db, { entities, logger, exposeErrors: options.exposeErrors });
  const openapi = generateOpenApiDocument(entities, {
    apiPath: paths.api,
    healthPath: paths.health ?? false,
    title: options.docs.title,
    version: options.docs.version,
    description: options.docs.description,
  });

  let pending: Promise<void> | undefined;
  const ready = (): Promise<void> => {
    pending ??= (options.syncTables ? syncEntityTables(db, entities, logger) : Promise.resolve()).catch(
      (error: unknown) => {
        pending = undefined; // Try again on the next request.
        throw new Error(`Could not prepare the database tables on ${db.description}: ${reasonOf(error)}`, {
          cause: error,
        });
      },
    );
    return pending;
  };

  // Requests that touch tables wait until they exist. When the database can't be reached, they get a 503.
  const waitUntilReady: RequestHandler = (_req, res, next) => {
    ready().then(
      () => next(),
      (error: Error) => {
        logger.error(error.message);
        handleServiceResponse(
          ServiceResponse.failure(
            "The database isn't available. Check that Postgres is running and DATABASE_URL points at it.",
            null,
            StatusCodes.SERVICE_UNAVAILABLE,
          ),
          res,
        );
      },
    );
  };

  const router = express.Router();
  const closers: Array<() => Promise<unknown>> = [];

  // MCP reads request bodies itself, so it's mounted before the API's body parsers.
  if (paths.mcp) {
    const mcp = createMcpRouter({
      entities,
      crudService,
      path: paths.mcp,
      apiPath: paths.api,
      // The document is a resource only where the docs serve it too.
      ...(paths.docs && { openapi }),
      allowedHosts: options.mcp.allowedHosts,
      maxBodySize: options.bodyLimit,
      ready: waitUntilReady,
      logger,
    });
    router.use(mcp.router);
    closers.push(mcp.close);
  }

  const api = express.Router();
  api.use(waitUntilReady, express.json({ limit: options.bodyLimit }), express.urlencoded({ extended: true }));
  for (const entity of entities) {
    api.use(`/${entity.dbConfig.tableName}`, createCrudRouter(entity, entities, crudService, options));
  }
  api.use(notFound, jsonErrorHandler(logger));
  router.use(paths.api, api);

  if (paths.health) router.get(paths.health, healthCheck(db));
  if (paths.docs)
    router.use(
      paths.docs,
      createDocsRouter(openapi, { docsPath: paths.docs, title: options.docs.title, headers: options.docs.headers }),
    );
  if (paths.llmsTxt) {
    router.use(
      createLlmsTxtRouter(entities, {
        path: paths.llmsTxt,
        title: options.docs.title,
        apiPath: paths.api,
        docsPath: paths.docs,
        mcpPath: paths.mcp,
      }),
    );
  }
  if (paths.admin) {
    router.use(
      paths.admin,
      createAdminRouter({
        adminPath: paths.admin,
        title: options.admin.title,
        entities,
        paths,
        headers: options.admin.headers,
      }),
    );
  }

  // Errors raised in AdminX's own routes. The app's routes never reach this router's error handler.
  router.use(jsonErrorHandler(logger));
  closers.push(() => db.close());

  return Object.assign(router as unknown as AdminxHandler, {
    ready,
    close: async () => {
      for (const close of closers) await close();
    },
    entities,
    openapi,
    paths,
  });
}
