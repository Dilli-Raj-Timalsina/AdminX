import type { IncomingMessage } from "node:http";
import { hostHeaderValidation, originValidation } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Router } from "express";

import type { CrudService } from "@/core/crud-service";
import type { IEntity } from "@/entities";
import type { Logger } from "@/logger";
import { createMcpServerFactory } from "./server";

// The limit express.json() applies to REST request bodies.
const MAX_REQUEST_BODY_SIZE = 100 * 1024;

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
  /** Hostnames the endpoint answers to. */
  allowedHosts: string[];
  logger: Logger;
};

/**
 * Serves MCP over Streamable HTTP without sessions: the 2026-07-28 protocol, and 2025-era clients through the SDK's
 * stateless fallback. Each request gets a fresh server from the factory.
 */
export const createMcpRouter = ({ entities, crudService, path, apiPath, allowedHosts, logger }: McpRouterOptions) => {
  const onerror = (error: Error) => logger.warn("MCP request failed", error);
  const handler = createMcpHandler(createMcpServerFactory(entities, crudService, { apiPath }), {
    onerror,
    maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
  });
  const handleRequest = toNodeHandler(handler, { onerror, maxRequestBodySize: MAX_REQUEST_BODY_SIZE });

  const router = Router();
  router.all(
    path,
    // DNS rebinding protection. A malicious web page can point its own hostname at 127.0.0.1 and have
    // the browser call this server, so answer only requests addressed to a known host, and refuse
    // browser requests from other origins. Clients that aren't browsers send no Origin header.
    hostHeaderValidation(allowedHosts),
    originValidation(allowedHosts),
    (req, res, next) => {
      // If the app parsed JSON bodies before AdminX (app.use(express.json())), the request stream has been read:
      // hand the parsed body over instead.
      handleRequest(req, res, bodyWasRead(req) ? req.body : undefined).catch(next);
    },
  );

  return {
    router,
    /** Ends open MCP streams, so the HTTP server can close. */
    close: () => handler.close(),
  };
};
