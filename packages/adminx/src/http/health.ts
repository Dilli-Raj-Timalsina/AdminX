import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import type { RequestHandler } from "express";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import type { Database } from "@/core/database";
import { ServiceResponse } from "@/core/service-response";
import { asyncHandler, handleServiceResponse } from "@/http/http-handler";
import { createApiResponse } from "@/openapi/responses";

const HealthSchema = z.object({ database: z.enum(["up", "down"]) });

/** Document the health check at `path` in the OpenAPI document. */
export const registerHealthPath = (registry: OpenAPIRegistry, path: string): void => {
  registry.registerPath({
    method: "get",
    path,
    operationId: "health_check",
    tags: ["Health Check"],
    summary: "Check that the service and its database are up",
    responses: {
      ...createApiResponse(HealthSchema, "Service and database are reachable"),
      ...createApiResponse(HealthSchema, "Database is unreachable", StatusCodes.SERVICE_UNAVAILABLE),
    },
  });
};

/** 200 when the database answers, 503 when it doesn't. */
export const healthCheck = (db: Pick<Database, "query">): RequestHandler =>
  asyncHandler(async (_req, res) => {
    try {
      await db.query("SELECT 1");
      return handleServiceResponse(ServiceResponse.success("Service is healthy", { database: "up" }), res);
    } catch {
      return handleServiceResponse(
        ServiceResponse.failure("Database is unreachable", { database: "down" }, StatusCodes.SERVICE_UNAVAILABLE),
        res,
      );
    }
  });
