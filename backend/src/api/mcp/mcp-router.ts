import { hostHeaderValidation, originValidation } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Router } from "express";

import { entityList } from "@/common/constants/entity-list";
import { env } from "@/common/utils/envConfig";
import { logger } from "@/common/utils/logger";
import { createMcpServerFactory } from "./mcp-server";

// The limit express.json() applies to REST request bodies.
const MAX_REQUEST_BODY_SIZE = 100 * 1024;

const allowedHosts = env.MCP_ALLOWED_HOSTS.split(",")
  .map((host) => host.trim())
  .filter(Boolean);

const onerror = (error: Error) => logger.warn({ err: error }, "MCP request failed");

/**
 * Serves MCP over Streamable HTTP without sessions: the 2026-07-28 protocol, and 2025-era clients
 * through the SDK's stateless fallback. Each request gets a fresh server from the factory.
 */
export const mcpHandler = createMcpHandler(createMcpServerFactory(entityList), {
  onerror,
  maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
});

const handleMcpRequest = toNodeHandler(mcpHandler, { onerror, maxRequestBodySize: MAX_REQUEST_BODY_SIZE });

/** Mount before express.json(): the MCP handler reads and checks request bodies itself. */
export const mcpRouter: Router = Router();

mcpRouter.all(
  "/mcp",
  // DNS rebinding protection. A malicious web page can point its own hostname at 127.0.0.1 and have
  // the browser call this server, so answer only requests addressed to a known host, and refuse
  // browser requests from other origins. Clients that aren't browsers send no Origin header.
  hostHeaderValidation(allowedHosts),
  originValidation(allowedHosts),
  (req, res, next) => {
    handleMcpRequest(req, res).catch(next);
  },
);
