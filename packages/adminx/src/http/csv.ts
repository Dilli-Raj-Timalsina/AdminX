import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type RequestHandler, type Response, raw } from "express";
import { StatusCodes } from "http-status-codes";

import { toCsv } from "@/core/export-csv";
import { ServiceResponse } from "@/core/service-response";
import type { IEntity } from "@/entities";
import { handleServiceResponse } from "./http-handler";

const CSV = "text/csv";

/** Sends rows as a CSV file to download, a batch at a time. */
export const sendCsv = async (
  entity: IEntity,
  batches: AsyncIterable<Array<Record<string, unknown>>>,
  res: Response,
): Promise<void> => {
  res.status(StatusCodes.OK).set({
    "Content-Type": `${CSV}; charset=utf-8`,
    "Content-Disposition": `attachment; filename="${entity.dbConfig.tableName}.csv"`,
  });
  if (res.req.method === "HEAD") {
    res.end();
    return;
  }
  // When a batch can't be read, or the client is gone, the pipeline closes the connection: the client sees that the
  // file is incomplete, and it's too late for another response. exportRows has logged the reason.
  await pipeline(Readable.from(toCsv(entity, batches)), res).catch(() => {});
};

const refuse = (res: Response, message: string, statusCode: StatusCodes) =>
  handleServiceResponse(ServiceResponse.failure(`Nothing was imported. ${message}`, null, statusCode), res);

const inUnits = (bytes: number) =>
  bytes >= 1024 ** 2 ? `${+(bytes / 1024 ** 2).toFixed(1)} MB` : `${+(bytes / 1024).toFixed(1)} kB`;

/** The file as text. Undefined when it isn't in this encoding, which would garble it without a word. */
const decode = (body: Buffer, charset: string): string | undefined => {
  try {
    return new TextDecoder(charset, { fatal: true }).decode(body);
  } catch {
    return undefined; // Bytes that mean nothing in it, or an encoding that Node.js doesn't know.
  }
};

/**
 * Reads a CSV file from the request's body to `res.locals.validated.body`, as text. Only `text/csv` will do: other
 * sites' pages can send `text/plain` and forms without asking the browser first, and no other type than that.
 */
export const readCsvBody = (limit: number): RequestHandler => {
  const readBody = raw({ type: CSV, limit });
  return (req, res, next) => {
    if (!req.is(CSV)) {
      const message = `Send the CSV file as the request's body, with the header Content-Type: ${CSV}`;
      return refuse(res, message, StatusCodes.UNSUPPORTED_MEDIA_TYPE);
    }
    readBody(req, res, (error?: unknown) => {
      if ((error as { type?: string } | undefined)?.type === "entity.too.large") {
        const message = `The file is larger than ${inUnits(limit)}. Split it, or raise api.importLimit in the AdminX config`;
        return refuse(res, message, StatusCodes.REQUEST_TOO_LONG);
      }
      if (error) return next(error);

      // The app may have read the body as text itself, before AdminX. An empty one isn't read at all.
      const { body } = req;
      const [, charset = "utf-8"] = /charset="?([^\s";]+)/i.exec(req.headers["content-type"] ?? "") ?? [];
      const text = typeof body === "string" ? body : Buffer.isBuffer(body) ? decode(body, charset) : "";
      // UTF-16 has a zero byte in every English letter, and is valid UTF-8 all the same.
      if (text === undefined || text.includes("\0")) {
        const message = `The file isn't ${charset.toUpperCase()} text. In Excel, save it as "CSV UTF-8 (Comma delimited)"`;
        return refuse(res, message, StatusCodes.BAD_REQUEST);
      }
      res.locals.validated.body = text;
      next();
    });
  };
};
