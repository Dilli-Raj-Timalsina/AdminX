import type { NextFunction, Request, RequestHandler, Response } from "express";
import { StatusCodes } from "http-status-codes";
import type { ZodTypeAny } from "zod";

import { ServiceResponse } from "@/common/models/service-response";

export const handleServiceResponse = (serviceResponse: ServiceResponse<any>, response: Response) => {
  return response.status(serviceResponse.statusCode).send(serviceResponse);
};

type RequestSchemas = Partial<Record<"params" | "query" | "body", ZodTypeAny>>;

/**
 * Validate request parts against Zod schemas. Handlers must read the parsed values from
 * `res.locals.validated` (unknown keys stripped, query strings coerced), never the raw request.
 */
export const validateRequest =
  (schemas: RequestSchemas): RequestHandler =>
  (req, res, next) => {
    const validated: Record<string, unknown> = {};
    for (const part of ["params", "query", "body"] as const) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        const issues = result.error.issues.map((issue) =>
          issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message,
        );
        const serviceResponse = ServiceResponse.failure(
          `Invalid input: ${issues.join("; ")}`,
          null,
          StatusCodes.BAD_REQUEST,
        );
        return handleServiceResponse(serviceResponse, res);
      }
      validated[part] = result.data;
    }
    res.locals.validated = validated;
    next();
  };

/** Express 4 ignores rejected promises; forward them to the error handler instead. */
export const asyncHandler =
  (handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    handler(req, res, next).catch(next);
  };
