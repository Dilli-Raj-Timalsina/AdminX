import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";

import { logger as defaultLogger } from "@/common/utils/logger";

// An incoming X-Request-Id is reused only if it looks like an id, so clients can't put arbitrary text in the logs.
const REQUEST_ID = /^[\w.:-]{1,128}$/;

const requestId = (req: IncomingMessage, res: ServerResponse) => {
  const incoming = req.headers["x-request-id"];
  const id = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader("X-Request-Id", id);
  return id;
};

// Logs one line per request when its response finishes: method, URL, status, response time and request id.
export const requestLogger = (logger: Logger = defaultLogger) =>
  pinoHttp({
    logger,
    genReqId: requestId,
    redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
    customSuccessMessage: (req, res, responseTime) =>
      `${req.method} ${req.url} ${res.statusCode} ${Math.round(responseTime)}ms`,
    customErrorMessage: (req, res, err) => `${req.method} ${req.url} ${res.statusCode} ${err.message}`,
  });
