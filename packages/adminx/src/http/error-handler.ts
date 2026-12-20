import type { ErrorRequestHandler, RequestHandler } from "express";
import { StatusCodes, getReasonPhrase } from "http-status-codes";

import { ServiceResponse } from "@/core/service-response";
import { handleServiceResponse } from "@/http/http-handler";
import type { Logger } from "@/logger";

/** A JSON 404 for paths under AdminX's own routes that match nothing. */
export const notFound: RequestHandler = (req, res) => {
  const serviceResponse = ServiceResponse.failure(
    `Route not found: ${req.method} ${req.originalUrl}`,
    null,
    StatusCodes.NOT_FOUND,
  );
  handleServiceResponse(serviceResponse, res);
};

/**
 * Respond with JSON instead of Express's default HTML error page. Errors from body parsing (malformed JSON, payload
 * too large) carry their own 4xx status. 5xx details are logged, never sent.
 */
export const jsonErrorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (err, _req, res, next) => {
    if (res.headersSent) return next(err);

    const status = Number(err?.status ?? err?.statusCode);
    const statusCode = status >= 400 && status < 600 ? status : StatusCodes.INTERNAL_SERVER_ERROR;
    if (statusCode >= 500) logger.error("Unhandled error", err);

    const message =
      statusCode >= 500
        ? getReasonPhrase(statusCode)
        : err?.expose && err.message
          ? err.message
          : getReasonPhrase(statusCode);
    handleServiceResponse(ServiceResponse.failure(message, null, statusCode), res);
  };
