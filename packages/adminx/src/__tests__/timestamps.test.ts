import { type IEntity, defineEntity, findEntityProblems, resolveEntity } from "@/entities";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  describeField,
  generateCreateSchema,
  generateEntitySchema,
  generateFilterSchema,
  generateUpdateSchema,
} from "@/core/crud-schema";
import { CrudService } from "@/core/crud-service";
import { generateTable } from "@/core/table-definition";
import { describeEntity } from "@/mcp/server";
import { toJsonSchema } from "@/mcp/tool-schema";
import { ProductEntity, validProduct } from "./fixtures";

const query = vi.fn();
const crudService = new CrudService({ query: (text, values) => query(text, values) });

const Stamped: IEntity = resolveEntity({ ...ProductEntity, dbConfig: { ...ProductEntity.dbConfig, timestamps: true } });
const columns = (entity: IEntity) => entity.fields.map((field) => field.dbConfig.columnName);
const fieldOf = (entity: IEntity, column: string) => entity.fields.find((f) => f.dbConfig.columnName === column)!;

describe("dbConfig.timestamps", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ id: "row-1" }] });
  });

  it("adds read-only created_at and updated_at fields", () => {
    expect(columns(Stamped).slice(-2)).toEqual(["created_at", "updated_at"]);
    expect(fieldOf(Stamped, "created_at")).toMatchObject({
      key: "createdAt",
      dbConfig: { type: "timestamptz", autoTimestamp: "create" },
      inputOptions: { type: "date", readOnly: true },
    });
    expect(fieldOf(Stamped, "updated_at").dbConfig.autoTimestamp).toBe("update");
  });

  it("leaves entities without the option untouched", () => {
    expect(resolveEntity(ProductEntity)).toEqual(ProductEntity);
    expect(generateTable(ProductEntity)).not.toContain("created_at");
  });

  it("lets a column with autoTimestamp be empty only when it's nullable", () => {
    const table = (nullable?: boolean) =>
      generateTable(
        resolveEntity({
          key: "visits",
          fields: [{ key: "endedAt", dbConfig: { type: "timestamptz", autoTimestamp: "update", nullable } }],
        }),
      );
    expect(table()).toContain('"ended_at" TIMESTAMPTZ NOT NULL DEFAULT now()');
    expect(table(true)).toContain('"ended_at" TIMESTAMPTZ DEFAULT now()');
  });

  it("refuses an entity that defines one of the columns itself", () => {
    const clash: IEntity = {
      ...ProductEntity,
      fields: [
        ...ProductEntity.fields,
        {
          key: "createdAt",
          dbConfig: { columnName: "created_at", type: "varchar" },
          inputOptions: { type: "text", label: "Created" },
        },
      ],
      dbConfig: { ...ProductEntity.dbConfig, timestamps: true },
    };
    expect(() => defineEntity(clash)).toThrow(
      'Entity "products", field "createdAt", dbConfig.columnName: dbConfig.timestamps adds this column too. Remove this field, or turn dbConfig.timestamps off.',
    );
  });

  it("resolves an entity that is already resolved to the same entity", () => {
    expect(resolveEntity(Stamped)).toEqual(Stamped);
    const timestamps = columns(resolveEntity(resolveEntity(Stamped))).filter((column) =>
      ["created_at", "updated_at"].includes(column),
    );
    expect(timestamps).toEqual(["created_at", "updated_at"]);
  });

  it("creates both columns with a database default", () => {
    const sql = generateTable(Stamped);
    expect(sql).toContain('"created_at" TIMESTAMPTZ NOT NULL DEFAULT now()');
    expect(sql).toContain('"updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()');
  });

  it("keeps them out of create and update input", () => {
    const stamps = { created_at: "2020-01-01T00:00:00Z", updated_at: "2020-01-01T00:00:00Z" };
    expect(generateCreateSchema(Stamped).shape).not.toHaveProperty("created_at");
    expect(generateCreateSchema(Stamped).parse({ ...validProduct, ...stamps })).not.toHaveProperty("created_at");
    expect(generateUpdateSchema(Stamped).parse({ stock: 1, ...stamps })).toEqual({ stock: 1 });
    expect(generateUpdateSchema(Stamped, { strict: true }).safeParse({ stock: 1, ...stamps }).success).toBe(false);
  });

  it("returns them as read-only, documented values and lets clients filter by them", () => {
    const schema = toJsonSchema(generateEntitySchema(Stamped)) as { properties: Record<string, object> };
    expect(schema.properties.created_at).toMatchObject({ type: "string", readOnly: true });
    expect(describeField(fieldOf(Stamped, "updated_at"))).toBe(
      "Updated at: Set by the server when the row is created or updated. A date-time, such as 2025-01-31T09:30:00Z.",
    );
    expect(
      generateFilterSchema(Stamped).parse({ created_at: { gte: "2025-01-01" }, updated_at: "2025-01-31" }),
    ).toEqual({
      created_at: { gte: "2025-01-01" },
      updated_at: { eq: "2025-01-31" },
    });
  });

  it("refreshes updated_at on every update and never writes either column from input", async () => {
    await crudService.update(Stamped, "abc", { stock: 5, created_at: "2020-01-01", updated_at: "2020-01-01" });
    expect(query).toHaveBeenCalledWith(
      'UPDATE "products" SET "stock" = $1, "updated_at" = now() WHERE "id" = $2 RETURNING *',
      [5, "abc"],
    );

    await crudService.create(Stamped, { name: "Desk", created_at: "2020-01-01" });
    expect(query).toHaveBeenLastCalledWith('INSERT INTO "products" ("name") VALUES ($1) RETURNING *', ["Desk"]);
  });

  it("rejects an update that only names the timestamps", async () => {
    const response = await crudService.update(Stamped, "abc", { updated_at: "2020-01-01" });
    expect(response.statusCode).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("tells agents the server sets them", () => {
    const fields = describeEntity(Stamped).fields;
    expect(fields.find((field) => field.column === "created_at")).toMatchObject({
      generated: true,
      requiredOnCreate: false,
    });
    expect(fields.find((field) => field.column === "name")).not.toHaveProperty("generated");
  });

  it("only allows autoTimestamp on date and time columns", () => {
    const broken: IEntity = {
      ...ProductEntity,
      fields: ProductEntity.fields.map((field) =>
        field.key === "sku" ? { ...field, dbConfig: { ...field.dbConfig, autoTimestamp: "create" } } : field,
      ),
    };
    expect(() => defineEntity(broken)).toThrow(
      'field "sku", dbConfig.autoTimestamp: needs a date, timestamp or timestamptz column, and this is a varchar column',
    );
    expect(findEntityProblems([Stamped])).toEqual([]);
  });
});
