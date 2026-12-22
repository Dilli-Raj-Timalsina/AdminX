import type { NextFunction, Request, RequestHandler, Response } from "express";
import { StatusCodes } from "http-status-codes";
import type { ZodType } from "zod";

import { type FieldError, ServiceResponse } from "@/core/service-response";
import { errorMap } from "@/core/zod-error";
import { parseQuery } from "./query";

export const handleServiceResponse = (serviceResponse: ServiceResponse<any>, response: Response) => {
  return response.status(serviceResponse.statusCode).send(serviceResponse);
};

type RequestSchemas = Partial<Record<"params" | "query" | "body", ZodType>>;

/**
 * Validate request parts against Zod schemas. Handlers must read the parsed values from
 * `res.locals.validated` (unknown keys stripped, query strings coerced), never the raw request.
 * A failure is a 400 whose message lists every problem, and whose `responseObject.errors` lists them one by one.
 */
export const validateRequest =
  (schemas: RequestSchemas): RequestHandler =>
  (req, res, next) => {
    const validated: Record<string, unknown> = {};
    for (const part of ["params", "query", "body"] as const) {
      const schema = schemas[part];
      if (!schema) continue;

      // The query is parsed here rather than taken from req.query, which depends on the app's query parser.
      const result = schema.safeParse(part === "query" ? parseQuery(req) : (req[part] ?? {}), { error: errorMap });
      if (!result.success) {
        const errors: FieldError[] = result.error.issues.map(({ path, message }) => ({
          in: part,
          path: path.map((key) => (typeof key === "symbol" ? String(key) : key)),
          message,
        }));
        const summary = errors.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message));
        const serviceResponse = ServiceResponse.failure(
          `Invalid input: ${summary.join("; ")}`,
          { errors },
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
