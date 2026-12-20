import { beforeEach, describe, expect, it, vi } from "vitest";

import { crudService } from "../crud-service";
import { ProductEntity } from "./fixtures";

const query = vi.fn();
vi.mock("@/common/utils/db", () => ({ pool: { query: (...args: unknown[]) => query(...args) } }));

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
    await crudService.findAll(ProductEntity, { is_active: true, stock: 3, "1=1 OR id": "x" });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE "is_active" = $1 AND "stock" = $2', [true, 3]);
  });

  it("lists everything when there are no filters", async () => {
    await crudService.findAll(ProductEntity, {});
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products"', []);
  });

  it("matches a null filter with IS NULL", async () => {
    await crudService.findAll(ProductEntity, { price: null, stock: 3 });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE "price" IS NULL AND "stock" = $1', [3]);
  });

  it("orders by primary key when asked for a page", async () => {
    await crudService.findAll(ProductEntity, { is_active: true }, { limit: 10, offset: 20 });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 ORDER BY "id" LIMIT $2 OFFSET $3',
      [true, 10, 20],
    );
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

  it("returns 500 for unexpected errors", async () => {
    query.mockRejectedValueOnce(new Error("connection refused"));
    expect((await crudService.findAll(ProductEntity, {})).statusCode).toBe(500);
  });
});
