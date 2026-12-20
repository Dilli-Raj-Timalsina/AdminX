import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { StatusCodes } from "http-status-codes";

import { type AdminxHandler, createHandler } from "@/adminx";
import { type AdminxConfig, type ResolvedConfig, resolveConfig } from "@/config";
import { ServiceResponse } from "@/core/service-response";
import { jsonErrorHandler, notFound } from "@/http/error-handler";
import { requestLogger } from "@/http/request-logger";

const list = (value: string | undefined) =>
  value
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean);

/** An Express app with request logging, security headers, CORS, rate limiting and AdminX mounted at the root. */
export const createApp = (options: ResolvedConfig) => {
  const handler = createHandler(options);
  const { server, paths } = options;
  const app = express();
  app.disable("x-powered-by");
  // Trust X-Forwarded-For only from a reverse proxy on this machine by default; trusting every hop would let
  // clients spoof their IP and bypass the rate limiter.
  app.set("trust proxy", server.trustProxy ?? "loopback");
  if (server.requestLog !== false) app.use(requestLogger(options.logger));

  const origins = server.cors ?? list(process.env.CORS_ORIGIN);
  if (origins && origins.length > 0) {
    const origin = origins === "*" || (Array.isArray(origins) && origins.includes("*")) ? "*" : origins;
    app.use(
      cors({
        origin,
        methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Mcp-Session-Id", "Mcp-Protocol-Version"],
      }),
    );
  }
  // Upgrading requests to https would break the admin panel when it's reached over plain http on a LAN address.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  if (server.rateLimit !== false) {
    app.use(
      rateLimit({
        windowMs: server.rateLimit?.windowMs ?? 60_000,
        limit: server.rateLimit?.limit ?? 1000,
        standardHeaders: true,
        legacyHeaders: false,
        message: ServiceResponse.failure(
          "Too many requests, please try again later.",
          null,
          StatusCodes.TOO_MANY_REQUESTS,
        ),
      }),
    );
  }

  app.use(handler);
  const home = paths.admin ?? paths.docs;
  if (home) app.get("/", (_req, res) => res.redirect(home));
  app.use(notFound, jsonErrorHandler(options.logger));

  return { app, handler };
};

export interface AdminxServer {
  /** The Node.js HTTP server. */
  server: Server;
  /** The server's base URL, such as http://localhost:8080. */
  url: string;
  handler: AdminxHandler;
  /** Stops accepting connections, ends MCP streams and closes the database pool. */
  close(): Promise<void>;
}

/**
 * Run AdminX as its own server, as `adminx start` does: it prepares the tables, then listens. Rejects when the
 * database can't be reached.
 */
export async function startServer(
  config: AdminxConfig,
  overrides: { port?: number; host?: string } = {},
): Promise<AdminxServer> {
  const options = resolveConfig(config);
  const { app, handler } = createApp(options);

  try {
    await handler.ready();
  } catch (error) {
    await handler.close();
    throw error;
  }

  const port = overrides.port ?? options.server.port ?? Number(process.env.PORT || 8080);
  const host = overrides.host ?? options.server.host ?? process.env.HOST ?? "localhost";
  const server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(port, host);
    listening.once("listening", () => resolve(listening));
    listening.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  const shownHost = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? `[${host}]` : host;

  return {
    server,
    url: `http://${shownHost}:${address.port}`,
    handler,
    close: async () => {
      // End MCP streams first: server.close() waits for every connection to finish.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await handler.close();
      server.closeIdleConnections?.();
      await closed;
    },
  };
}
