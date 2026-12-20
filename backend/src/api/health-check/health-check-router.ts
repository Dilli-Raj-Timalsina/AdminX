import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import express, { type Request, type Response, type Router } from "express";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { createApiResponse } from "@/api-docs/open-api-response-builders";
import { ServiceResponse } from "@/common/models/service-response";
import { pool } from "@/common/utils/db";
import { asyncHandler, handleServiceResponse } from "@/common/utils/http-handler";

export const healthCheckRegistry = new OpenAPIRegistry();
export const healthCheckRouter: Router = express.Router();

const HealthSchema = z.object({ database: z.enum(["up", "down"]) });

healthCheckRegistry.registerPath({
  method: "get",
  path: "/health-check",
  operationId: "health_check",
  tags: ["Health Check"],
  responses: {
    ...createApiResponse(HealthSchema, "Service and database are reachable"),
    ...createApiResponse(HealthSchema, "Database is unreachable", StatusCodes.SERVICE_UNAVAILABLE),
  },
});

healthCheckRouter.get(
  "/",
  asyncHandler(async (_req: Request, res: Response) => {
    try {
      await pool.query("SELECT 1");
      return handleServiceResponse(ServiceResponse.success("Service is healthy", { database: "up" }), res);
    } catch {
      return handleServiceResponse(
        ServiceResponse.failure("Database is unreachable", { database: "down" }, StatusCodes.SERVICE_UNAVAILABLE),
        res,
      );
    }
  }),
);
