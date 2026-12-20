import { entityList } from "@adminx/entities";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";

import { llmsTxtRouter } from "@/api-docs/llms-txt";
import { openAPIRouter } from "@/api-docs/open-api-router";
import { assertValidEntities } from "@/api/crud/helpers/entity-utils";
import generateCrudRoutes from "@/api/crud/helpers/generate-crud-routes";
import { healthCheckRouter } from "@/api/health-check/health-check-router";
import { mcpRouter } from "@/api/mcp/mcp-router";
import errorHandler from "@/common/middleware/error-handler";
import rateLimiter from "@/common/middleware/rate-limiter";
import { requestLogger } from "@/common/middleware/request-logger";
import { env } from "@/common/utils/envConfig";

// Catch broken entity definitions at boot rather than on the first request.
assertValidEntities(entityList);

// CORS_ORIGIN is "*" or a comma-separated list of origins.
const corsOrigin = env.CORS_ORIGIN === "*" ? "*" : env.CORS_ORIGIN.split(",").map((origin) => origin.trim());

const app: Express = express();

// Trust X-Forwarded-For only from a reverse proxy on this machine; trusting every hop would let clients
// spoof their IP and bypass the rate limiter. Behind a remote load balancer, set this to its hop count.
app.set("trust proxy", "loopback");

// Middlewares
app.use(requestLogger());
app.use(
  cors({
    origin: corsOrigin,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  }),
);
app.use(helmet());
app.use(rateLimiter);

// MCP endpoint for AI agents. It parses its own request bodies, so it goes before the body parsers.
if (env.MCP_ENABLED) {
  app.use(mcpRouter);
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Generated CRUD routes, one router per entity
for (const entity of entityList) {
  app.use(`/api/${entity.dbConfig.tableName}`, generateCrudRoutes(entity));
}

// Routes
app.use("/health-check", healthCheckRouter);

// Swagger UI
app.use("/api-docs", openAPIRouter);

// A markdown summary of the API for language models: https://llmstxt.org
app.use(llmsTxtRouter(entityList, { mcp: env.MCP_ENABLED }));

// Error handlers
app.use(errorHandler());

export { app };
