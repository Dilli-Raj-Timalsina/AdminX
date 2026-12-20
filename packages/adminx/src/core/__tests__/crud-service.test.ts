import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProductEntity } from "../../__tests__/fixtures";
import { CrudService } from "../crud-service";

const query = vi.fn();
const crudService = new CrudService({ query: (text, values) => query(text, values) });

describe("CrudService", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ id: "row-1" }] });
  });

  it("puts only quoted entity columns into the SQL text; values go in as parameters", async () => {
    await crudService.create(ProductEntity, { name: "Desk", "name) VALUES ($1) --": "x", stock: undefined });
    expect(query).toHaveBeenCalledWith('INSERT INTO "products" ("name") VALUES ($1) RETURNING *', ["Desk"]);
  });

  it("builds parameterised equality filters", async () => {
    await crudService.findAll(ProductEntity, { filters: { is_active: true, stock: 3, "1=1 OR id": "x" } });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 AND "stock" = $2 ORDER BY "id"',
      [true, 3],
    );
  });

  it("builds each operator's condition, with every value bound as a parameter", async () => {
    await crudService.findAll(ProductEntity, {
      filters: {
        stock: { gte: 3, lt: 10 },
        status: { in: ["draft", "live"] },
        name: { contains: "50%" },
        price: { ne: 9.5 },
        launched_at: { null: false },
      },
    });
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "products" WHERE "stock" >= $1 AND "stock" < $2 AND "status" = ANY($3) AND "name" ILIKE $4 ESCAPE '\\' AND "price" IS DISTINCT FROM $5 AND "launched_at" IS NOT NULL ORDER BY "id"`,
      [3, 10, ["draft", "live"], "%50\\%%", 9.5],
    );
  });

  it("matches NULL with eq null or null true, and anything else with ne null", async () => {
    await crudService.findAll(ProductEntity, {
      filters: { price: { ne: null }, launched_at: { null: true, eq: null } },
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NOT NULL AND "launched_at" IS NULL AND "launched_at" IS NULL ORDER BY "id"',
      [],
    );
  });

  it("checks a multi-select's list with jsonb containment, its options sent as JSON text", async () => {
    const tags = {
      key: "tags",
      dbConfig: { columnName: "tags", type: "jsonb" as const },
      inputOptions: { type: "multi-select" as const, label: "Tags", selectOptions: [{ label: "New", value: "new" }] },
    };
    const Tagged = { ...ProductEntity, fields: [...ProductEntity.fields, tags] };
    await crudService.findAll(Tagged, { filters: { tags: { has: ["new", "sale"] } } });
    expect(query).toHaveBeenLastCalledWith('SELECT * FROM "products" WHERE "tags" @> $1::jsonb ORDER BY "id"', [
      '["new","sale"]',
    ]);
    await crudService.findAll(Tagged, { filters: { tags: ["new"] } });
    expect(query).toHaveBeenLastCalledWith('SELECT * FROM "products" WHERE "tags" @> $1::jsonb ORDER BY "id"', [
      '["new"]',
    ]);
  });

  it("matches NULL with a bare null, in jsonb columns too", async () => {
    const tags = {
      key: "tags",
      dbConfig: { columnName: "tags", type: "jsonb" as const, nullable: true },
      inputOptions: { type: "multi-select" as const, label: "Tags", selectOptions: [{ label: "New", value: "new" }] },
    };
    const Tagged = { ...ProductEntity, fields: [...ProductEntity.fields, tags] };
    await crudService.findAll(Tagged, { filters: { price: null, metadata: null, tags: null } });
    expect(query).toHaveBeenLastCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NULL AND "metadata" IS NULL AND "tags" IS NULL ORDER BY "id"',
      [],
    );
  });

  it("leaves out operators a column doesn't support, and anything that isn't an operator", async () => {
    await crudService.findAll(ProductEntity, {
      filters: { is_active: { gt: true }, stock: { contains: "3" }, metadata: { eq: {} }, name: { "1=1; --": "x" } },
    });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id"', []);
  });

  it("aggregates every matching row into one group without groupBy", async () => {
    query.mockResolvedValue({ rows: [{ count: "3", a0: "12", a1: "9.5" }] });
    const result = await crudService.aggregate(ProductEntity, {
      filters: { status: "live" },
      sum: ["stock"],
      avg: ["price"],
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT COUNT(*) AS "count", SUM("stock") AS "a0", AVG("price") AS "a1" FROM "products" WHERE "status" = $1',
      ["live"],
    );
    expect(result.responseObject).toEqual({
      groups: [{ group: {}, count: 3, sum: { stock: 12 }, avg: { price: 9.5 } }],
      hasMore: false,
    });
  });

  it("groups by columns and date periods, sorted, asking for one group more than the limit", async () => {
    query.mockResolvedValue({
      rows: [
        { g0: "2026-12-01", g1: "live", count: "5", a0: 20 },
        { g0: "2026-11-01", g1: "live", count: "2", a0: 8 },
        { g0: "2026-11-01", g1: "draft", count: "1", a0: null },
      ],
    });
    const result = await crudService.aggregate(ProductEntity, {
      groupBy: [{ column: "launched_at", interval: "month" }, { column: "status" }],
      max: ["price"],
      sort: [{ by: "count", descending: true }],
      limit: 2,
    });
    expect(query).toHaveBeenCalledWith(
      `SELECT to_char(date_trunc('month', "launched_at"), 'YYYY-MM-DD') AS "g0", "status" AS "g1", COUNT(*) AS "count", MAX("price") AS "a0" FROM "products" GROUP BY 1, 2 ORDER BY "count" DESC, "g0", "g1" LIMIT $1`,
      [3],
    );
    expect(result.responseObject).toEqual({
      groups: [
        { group: { launched_at: "2026-12-01", status: "live" }, count: 5, max: { price: 20 } },
        { group: { launched_at: "2026-11-01", status: "live" }, count: 2, max: { price: 8 } },
      ],
      hasMore: true,
    });
  });

  it("computes a function the sort names, and leaves out what the entity can't aggregate", async () => {
    query.mockResolvedValue({ rows: [] });
    await crudService.aggregate(ProductEntity, {
      groupBy: [
        { column: "status", interval: "month" },
        { column: "metadata" },
        { column: '"id"; DROP TABLE products; --' },
        { column: "status" },
      ],
      sum: ["name", "stock"],
      sort: [{ by: "sum.price", descending: true }, { by: "avg.name" }, { by: "1; --" }],
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT "status" AS "g0", COUNT(*) AS "count", SUM("stock") AS "a0", SUM("price") AS "a1" FROM "products" GROUP BY 1 ORDER BY "a1" DESC, "g0" LIMIT $1',
      [101],
    );
  });

  it("lists everything, by primary key, when there are no filters", async () => {
    await crudService.findAll(ProductEntity);
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id"', []);
  });

  it("matches a null filter with IS NULL", async () => {
    await crudService.findAll(ProductEntity, { filters: { price: null, stock: 3 } });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NULL AND "stock" = $1 ORDER BY "id"',
      [3],
    );
  });

  it("passes LIMIT and OFFSET as parameters", async () => {
    await crudService.findAll(ProductEntity, { filters: { is_active: true }, limit: 10, offset: 20 });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 ORDER BY "id" LIMIT $2 OFFSET $3',
      [true, 10, 20],
    );
  });

  it("sorts by sortable columns only, then by primary key", async () => {
    await crudService.findAll(ProductEntity, {
      sort: [
        { column: "stock", descending: true },
        { column: "name" },
        { column: "metadata" },
        { column: '"id"; DROP TABLE products; --' },
      ],
    });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "stock" DESC, "name", "id"', []);
  });

  it("doesn't add the primary key again when the sort names it", async () => {
    await crudService.findAll(ProductEntity, { sort: [{ column: "id", descending: true }] });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id" DESC', []);
  });

  it("searches every text column with one parameter, its wildcards escaped", async () => {
    await crudService.findAll(ProductEntity, { filters: { stock: 3 }, search: "50%_off\\" });
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "products" WHERE "stock" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "sku" ILIKE $2 ESCAPE '\\' OR "warehouse" ILIKE $2 ESCAPE '\\' OR "status" ILIKE $2 ESCAPE '\\') ORDER BY "id"`,
      [3, "%50\\%\\_off\\\\%"],
    );
  });

  it("matches nothing when no column can be searched, without an unused parameter", async () => {
    const fields = ProductEntity.fields.filter((field) => !["char", "varchar", "text"].includes(field.dbConfig.type));
    await crudService.findAll({ ...ProductEntity, fields }, { search: "desk" });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE FALSE ORDER BY "id"', []);
  });

  it("counts the rows that match the filters and search", async () => {
    query.mockResolvedValue({ rows: [{ total: "42" }] });
    const response = await crudService.count(ProductEntity, { filters: { is_active: true }, search: "desk" });
    expect(query).toHaveBeenCalledWith(
      `SELECT COUNT(*) AS total FROM "products" WHERE "is_active" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "sku" ILIKE $2 ESCAPE '\\' OR "warehouse" ILIKE $2 ESCAPE '\\' OR "status" ILIKE $2 ESCAPE '\\')`,
      [true, "%desk%"],
    );
    expect(response.responseObject).toBe(42);
  });

  it("returns a page of rows with the number of matching rows on all pages", async () => {
    const rows = [{ id: "row-11" }, { id: "row-12" }];
    query.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT COUNT") ? { rows: [{ total: "12" }] } : { rows },
    );
    const response = await crudService.findPage(ProductEntity, {
      filters: { is_active: true },
      sort: [{ column: "name" }],
      page: 2,
      pageSize: 10,
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 ORDER BY "name", "id" LIMIT $2 OFFSET $3',
      [true, 10, 10],
    );
    expect(query).toHaveBeenCalledWith('SELECT COUNT(*) AS total FROM "products" WHERE "is_active" = $1', [true]);
    expect(response.statusCode).toBe(200);
    expect(response.responseObject).toEqual({ rows, total: 12, page: 2, pageSize: 10 });
  });

  it("fails the page when counting fails", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("SELECT COUNT")) throw new Error("connection lost");
      return { rows: [] };
    });
    const response = await crudService.findPage(ProductEntity, { page: 1, pageSize: 10 });
    expect(response.success).toBe(false);
    expect(response.statusCode).toBe(500);
  });

  it("never updates the primary key", async () => {
    await crudService.update(ProductEntity, "abc", { id: "other", stock: 5 });
    expect(query).toHaveBeenCalledWith('UPDATE "products" SET "stock" = $1 WHERE "id" = $2 RETURNING *', [5, "abc"]);
  });

  it("refuses an update with nothing to change", async () => {
    const response = await crudService.update(ProductEntity, "abc", { id: "other" });
    expect(response.statusCode).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("returns the created row with status 201", async () => {
    const response = await crudService.create(ProductEntity, { name: "Desk" });
    expect(response.statusCode).toBe(201);
    expect(response.responseObject).toEqual({ id: "row-1" });
  });

  it("returns 404 when no row matched", async () => {
    query.mockResolvedValue({ rows: [] });
    expect((await crudService.findById(ProductEntity, "abc")).statusCode).toBe(404);
    expect((await crudService.update(ProductEntity, "abc", { stock: 1 })).statusCode).toBe(404);
    expect((await crudService.delete(ProductEntity, "abc")).statusCode).toBe(404);
  });

  it("maps Postgres constraint errors to client errors", async () => {
    query.mockRejectedValueOnce(
      Object.assign(new Error("duplicate key value"), { code: "23505", detail: "Key (sku)=(D-1) already exists." }),
    );
    const conflict = await crudService.create(ProductEntity, { sku: "D-1" });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.message).toBe("Key (sku)=(D-1) already exists.");

    query.mockRejectedValueOnce(Object.assign(new Error('null value in column "name"'), { code: "23502" }));
    expect((await crudService.create(ProductEntity, {})).statusCode).toBe(400);
  });

  it("names the columns a constraint error is about", async () => {
    const fail = (error: object) => {
      query.mockRejectedValueOnce(Object.assign(new Error("constraint"), error));
      return crudService.create(ProductEntity, { name: "Desk" });
    };
    const detail = "Key (sku, warehouse)=(D-1, A) already exists.";
    expect((await fail({ code: "23505", detail })).responseObject).toEqual({
      errors: [
        { in: "body", path: ["sku"], message: detail },
        { in: "body", path: ["warehouse"], message: detail },
      ],
    });
    expect((await fail({ code: "23502", column: "name" })).responseObject).toEqual({
      errors: [{ in: "body", path: ["name"], message: "constraint" }],
    });
    // An expression index names no column, and an error without a column names nothing.
    expect((await fail({ code: "23505", detail: "Key (lower(sku))=(d-1) already exists." })).responseObject).toBeNull();
    expect((await fail({ code: "22P02" })).responseObject).toBeNull();
  });

  it("returns 500 for unexpected errors", async () => {
    query.mockRejectedValueOnce(new Error("connection refused"));
    expect((await crudService.findAll(ProductEntity, {})).statusCode).toBe(500);
  });
});
