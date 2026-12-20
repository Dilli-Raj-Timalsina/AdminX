import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

import type { Logger } from "@/logger";

// An incoming X-Request-Id is reused only if it looks like an id, so clients can't put arbitrary text in the logs.
const REQUEST_ID = /^[\w.:-]{1,128}$/;

/**
 * Gives each request an id and logs one line when its response finishes: method, URL, status, response time and id,
 * such as `GET /api/products?page=2 200 4ms 9b1d…`. The id is sent back in the X-Request-Id header; a client's own
 * X-Request-Id is reused when it looks like an id. Headers aren't logged, so credentials and cookies never are.
 */
export const requestLogger =
  (logger: Logger): RequestHandler =>
  (req, res, next) => {
    const incoming = req.headers["x-request-id"];
    const id = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader("X-Request-Id", id);

    const started = process.hrtime.bigint();
    const line = (outcome: string) => {
      const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
      return `${req.method} ${req.originalUrl} ${outcome} ${ms}ms ${id}`;
    };
    // A response either finishes, or its connection closes first: a client that gave up, or a stream that ended.
    const onFinish = () => {
      res.off("close", onClose);
      const message = line(String(res.statusCode));
      if (res.statusCode >= 500) logger.error(message);
      else logger.info(message);
    };
    const onClose = () => {
      res.off("finish", onFinish);
      logger.info(line("closed"));
    };
    res.once("finish", onFinish);
    res.once("close", onClose);
    next();
  };
