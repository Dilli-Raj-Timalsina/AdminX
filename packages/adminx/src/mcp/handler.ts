import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import { hostHeaderValidation, originValidation } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { type RequestHandler, Router } from "express";

import type { CrudService } from "@/core/crud-service";
import type { IEntity } from "@/entities";
import type { Logger } from "@/logger";
import type { OpenApiDocument } from "@/openapi/document";
import { createMcpServerFactory } from "./server";

/** Whether a body parser already read the request: body-parser 1 sets `_body`, and 2 checks the stream as here. */
const bodyWasRead = (req: IncomingMessage & { _body?: boolean; body?: unknown }) =>
  req.body !== undefined && (req._body === true || req.readableEnded || (req.complete && !req.readable));

export type McpRouterOptions = {
  entities: IEntity[];
  crudService: CrudService;
  /** Where the endpoint is served, such as "/mcp". */
  path: string;
  /** Where the REST API is served, for describe_entities. */
  apiPath: string;
  /** The REST API's OpenAPI document, served as a resource; left out when the docs are turned off. */
  openapi?: OpenApiDocument;
  /** Hostnames the endpoint answers to. */
  allowedHosts: string[];
  /** The largest request body accepted, in bytes: api.bodyLimit, as for REST. */
  maxBodySize: number;
  /** Runs after the host and origin checks and before the request is handled: waits until the tables exist. */
  ready: RequestHandler;
  logger: Logger;
};

/**
 * Serves MCP over Streamable HTTP without sessions: the 2026-07-28 protocol, and 2025-era clients through the SDK's
 * stateless fallback. Each request gets a fresh server from the factory.
 */
export const createMcpRouter = ({
  entities,
  crudService,
  path,
  apiPath,
  openapi,
  allowedHosts,
  maxBodySize,
  ready,
  logger,
}: McpRouterOptions) => {
  const onerror = (error: Error) => logger.warn("MCP request failed", error);
  const createServer = createMcpServerFactory(entities, crudService, { apiPath, openapi });
  // Where AdminX is mounted, such as "" or "/backoffice", for the request being handled. The SDK's request is built
  // from req.url, which Express strips of the mount path.
  const mountPaths = new AsyncLocalStorage<string>();
  const handler = createMcpHandler(() => createServer({ mountPath: mountPaths.getStore() ?? "" }), {
    onerror,
    maxRequestBodySize: maxBodySize,
  });
  const handleRequest = toNodeHandler(handler, { onerror, maxRequestBodySize: maxBodySize });

  const router = Router();
  router.all(
    path,
    // DNS rebinding protection. A malicious web page can point its own hostname at 127.0.0.1 and have
    // the browser call this server, so answer only requests addressed to a known host, and refuse
    // browser requests from other origins. Clients that aren't browsers send no Origin header.
    hostHeaderValidation(allowedHosts),
    originValidation(allowedHosts),
    ready,
    (req, res, next) => {
      // If the app parsed JSON bodies before AdminX (app.use(express.json())), the request stream has been read:
      // hand the parsed body over instead.
      // This router is mounted without a path of its own, so the base URL is where AdminX is mounted.
      mountPaths.run(req.baseUrl, () => handleRequest(req, res, bodyWasRead(req) ? req.body : undefined)).catch(next);
    },
  );

  return {
    router,
    /** Ends open MCP streams, so the HTTP server can close. */
    close: () => handler.close(),
  };
};
