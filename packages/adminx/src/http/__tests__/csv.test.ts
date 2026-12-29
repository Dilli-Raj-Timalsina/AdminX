import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CodeEntity, CounterEntity, EveryTypeEntity } from "@/__tests__/fixtures";
import { createTestApp, listen } from "@/__tests__/helpers";
import { EXPORT_BATCH } from "@/core/crud-service";

const query = vi.fn();
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let baseUrl: string;
let close: () => Promise<unknown>;

beforeAll(async () => {
  const { app } = createTestApp(query, {
    entities: [CodeEntity, CounterEntity, EveryTypeEntity],
    api: { importLimit: "2kb" },
    logger,
  });
  ({ baseUrl, close } = await listen(app));
});

afterAll(() => close());

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [{ total: "0" }] });
  logger.error.mockReset();
});

const post = async (path: string, body: string | Buffer, type = "text/csv") => {
  const response = await fetch(`${baseUrl}/api/${path}`, { method: "POST", body, headers: { "content-type": type } });
  return { status: response.status, body: (await response.json()) as any };
};

describe("GET /:table/export", () => {
  it("sends every matching row as a CSV file to download", async () => {
    query.mockResolvedValue({
      rows: [
        { id: "a", meaning: 'Alpha, "first"' },
        { id: "=b", meaning: "" },
        { id: "नेपाल", meaning: null },
      ],
    });
    const response = await fetch(`${baseUrl}/api/codes/export?meaning[contains]=a&search=x&sort=-meaning`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="codes.csv"');
    // The byte order mark tells Excel that it's UTF-8. text() would leave it out.
    expect(Buffer.from(await response.arrayBuffer()).toString("utf8")).toBe(
      `\uFEFFid,meaning\r\na,"Alpha, ""first"""\r\n'=b,""\r\nनेपाल,\r\n`,
    );
    expect(query).toHaveBeenCalledExactlyOnceWith(
      `SELECT "id", "meaning", "meaning"::TEXT AS "adminx_key_0", "id"::TEXT AS "adminx_key_1" FROM "codes" WHERE "meaning" ILIKE $1 ESCAPE '\\' AND ("id" ILIKE $2 ESCAPE '\\' OR "meaning" ILIKE $2 ESCAPE '\\') ORDER BY "meaning" DESC, "id" LIMIT $3`,
      ["%a%", "%x%", EXPORT_BATCH],
    );
  });

  it("reads the rows in batches, each after the last row of the one before", async () => {
    const rows = Array.from({ length: EXPORT_BATCH }, (_, index) => ({ id: index, hits: 1, adminx_key_0: `${index}` }));
    query
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [{ id: 5_000, hits: 2, adminx_key_0: "5000" }] });
    const text = await (await fetch(`${baseUrl}/api/counters/export`)).text();
    expect(text.trim().split("\r\n")).toHaveLength(1 + EXPORT_BATCH + 1);
    expect(text.endsWith("5000,2\r\n")).toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenLastCalledWith(
      'SELECT "id", "hits", "id"::TEXT AS "adminx_key_0" FROM "counters" WHERE ("id" > $1) ORDER BY "id" LIMIT $2',
      [`${EXPORT_BATCH - 1}`, EXPORT_BATCH],
    );
  });

  it("answers a query that fails like any other, and cuts the file off when a later one does", async () => {
    query.mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "XX000" }));
    const failed = await fetch(`${baseUrl}/api/counters/export`);
    expect(failed.status).toBe(500);
    expect(failed.headers.get("content-disposition")).toBeNull();

    logger.error.mockReset();
    const rows = Array.from({ length: EXPORT_BATCH }, (_, index) => ({ id: index, hits: 1, adminx_key_0: `${index}` }));
    query.mockResolvedValueOnce({ rows }).mockRejectedValueOnce(new Error("lost the connection"));
    const cut = fetch(`${baseUrl}/api/counters/export`).then((response) => response.text());
    await expect(cut).rejects.toThrow();
    expect(logger.error).toHaveBeenCalledExactlyOnceWith("exportRows failed", expect.any(Error));
  });

  it("refuses pages, and columns that the table doesn't have", async () => {
    for (const parameters of ["page=2", "pageSize=10", "colour=red", "sort=colour"]) {
      expect((await fetch(`${baseUrl}/api/codes/export?${parameters}`)).status, parameters).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("answers HEAD without reading more than the first batch", async () => {
    const response = await fetch(`${baseUrl}/api/codes/export`, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("codes.csv");
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("POST /:table/import", () => {
  it("creates every row with one statement, whose only values are its parameters", async () => {
    const { status, body } = await post("codes/import", "id,meaning\na,Alpha\nb,Beta\n");
    expect({ status, ...body }).toMatchObject({ status: 200, responseObject: { created: 2, updated: 0 } });
    expect(query).toHaveBeenCalledExactlyOnceWith(
      'WITH "adminx_given" AS (INSERT INTO "codes" ("id", "meaning") OVERRIDING SYSTEM VALUE SELECT "id", "meaning" FROM jsonb_populate_recordset(NULL::"codes", $1::jsonb)) SELECT',
      [
        JSON.stringify([
          { id: "a", meaning: "Alpha" },
          { id: "b", meaning: "Beta" },
        ]),
      ],
    );
  });

  it("changes the records that are there with ?existing=update", async () => {
    query.mockResolvedValue({ rows: [{ total: "1" }] });
    const { body } = await post("codes/import?existing=update", "id,meaning\na,Alpha\nb,Beta\n");
    expect(body.responseObject).toEqual({ created: 1, updated: 1 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toBe(
      [
        'WITH "adminx_file" AS (SELECT "id", "meaning" FROM jsonb_populate_recordset(NULL::"codes", $1::jsonb)),',
        '"adminx_updated" AS (UPDATE "codes" AS "adminx_row" SET "meaning" = "adminx_file"."meaning" FROM "adminx_file" WHERE "adminx_row"."id" = "adminx_file"."id" RETURNING "adminx_row"."id"),',
        '"adminx_created" AS (INSERT INTO "codes" ("id", "meaning") OVERRIDING SYSTEM VALUE SELECT "id", "meaning" FROM "adminx_file" WHERE NOT EXISTS (SELECT FROM "adminx_updated" WHERE "adminx_updated"."id" = "adminx_file"."id"))',
        'SELECT COUNT(*) AS total FROM "adminx_updated"',
      ].join(" "),
    );
    expect((await post("codes/import?existing=replace", "id\na")).status).toBe(400);
  });

  it("moves the id's sequence past the ids in the file, and generates the others in the same statement", async () => {
    await post("counters/import", "id,hits\n7,1\n,2\n");
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenNthCalledWith(1, expect.stringMatching(/^SELECT setval\(/), ['"counters"', "id", 7]);
    expect(query.mock.calls[1][0]).toMatch(
      /^WITH "adminx_given" AS \(INSERT INTO "counters" \("id", "hits"\) .*\), "adminx_generated" AS \(INSERT INTO "counters" \("hits"\) SELECT .*\) SELECT$/,
    );
    expect(query.mock.calls[1][1]).toEqual(['[{"id":7,"hits":1}]', '[{"hits":2}]']);
  });

  it("runs no query when anything in the file is wrong", async () => {
    const { status, body } = await post("counters/import", "id,hits\n1,1\n2,lots\n");
    expect(status).toBe(400);
    expect(body.message).toBe("Nothing was imported. Row 3, hits: Expected a number, such as 1234.5");
    expect(body.responseObject.errors).toEqual([
      { in: "body", path: [3, "hits"], message: "Expected a number, such as 1234.5" },
    ]);
    expect(query).not.toHaveBeenCalled();
  });

  it("refuses NUL characters, which Postgres can't store, in a file, in its JSON and in an export's search", async () => {
    expect((await post("codes/import", "id,meaning\na,b\0d\n")).status).toBe(400);
    const { status, body } = await post(
      "every_types/import",
      `label,status,rank,price,is_active,happened_at,details\na,draft,1,1,yes,2026-01-02,"{""a"": ""\\u0000""}"\n`,
    );
    expect(status).toBe(400);
    expect(body.message).toContain("Row 2, details: Can't contain a NUL character");
    expect((await fetch(`${baseUrl}/api/codes/export?search=%00`)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("finds the row that a conflict is about", async () => {
    const detail = "Key (id)=(b) already exists.";
    query.mockRejectedValue(Object.assign(new Error("duplicate key"), { code: "23505", detail }));
    const { status, body } = await post("codes/import", "id,meaning\na,Alpha\nb,Beta\n");
    expect(status).toBe(409);
    expect(body.message).toBe(`Nothing was imported. Row 3, id: ${detail}`);
    expect(body.responseObject.errors).toEqual([{ in: "body", path: [3, "id"], message: detail }]);
  });

  it("takes only text/csv, which other sites' pages can't send without asking the browser", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/json"]) {
      const { status, body } = await post("codes/import", type.endsWith("json") ? "{}" : "id,meaning\na,b", type);
      expect(status, type).toBe(415);
      expect(body.message).toContain("Content-Type: text/csv");
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("reads other encodings when the request names them, and refuses to garble text", async () => {
    const latin = Buffer.from("id,meaning\na,Caf\u00e9", "latin1");
    const garbled = await post("codes/import", latin);
    expect(garbled.status).toBe(400);
    expect(garbled.body.message).toContain("isn't UTF-8 text");
    expect((await post("codes/import", Buffer.from("id,meaning\na,b", "utf16le"))).status).toBe(400);
    expect((await post("codes/import", latin, "text/csv; charset=klingon")).status).toBe(400);
    expect(query).not.toHaveBeenCalled();

    expect((await post("codes/import", latin, "text/csv; charset=windows-1252")).status).toBe(200);
    expect(query.mock.calls[0][1]).toEqual(['[{"id":"a","meaning":"Caf\u00e9"}]']);
  });

  it("says how large a file may be", async () => {
    const { status, body } = await post("codes/import", `id,meaning\na,${"x".repeat(3_000)}`);
    expect(status).toBe(413);
    expect(body.message).toContain("larger than 2 kB");
    expect(body.message).toContain("api.importLimit");
    expect((await post("codes/import", "")).body.message).toBe("Nothing was imported. The file is empty");
  });

  it("works in an app that has read the body as text already", async () => {
    const { handler } = createTestApp(query, { entities: [CodeEntity] });
    const app = express().use(express.text({ type: "*/*" }), handler);
    const other = await listen(app);
    const response = await fetch(`${other.baseUrl}/api/codes/import`, {
      method: "POST",
      body: "id,meaning\na,b",
      headers: { "content-type": "text/csv" },
    });
    await other.close();
    expect(response.status).toBe(200);
  });
});
