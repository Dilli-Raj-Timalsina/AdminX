import { describe, expect, it } from "vitest";

import { ProductEntity, validProduct } from "../../__tests__/fixtures";
import {
  describeField,
  generateCreateSchema,
  generateFilterSchema,
  generateIdSchema,
  generateUpdateSchema,
  generateWhereSchema,
} from "../generate-crud-schema";

const UUID = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";

const issues = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) =>
  result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) ?? [];

describe("generateCreateSchema", () => {
  const schema = generateCreateSchema(ProductEntity);

  it("accepts a valid body without an id (Postgres generates it)", () => {
    expect(schema.safeParse(validProduct).success).toBe(true);
  });

  it("strips keys that are not entity columns", () => {
    const parsed = schema.parse({ ...validProduct, "name) VALUES ('x') --": "x", role: "admin" });
    expect(Object.keys(parsed)).not.toContain("name) VALUES ('x') --");
    expect(Object.keys(parsed)).not.toContain("role");
  });

  it("validates a client-supplied id", () => {
    expect(schema.safeParse({ ...validProduct, id: UUID }).success).toBe(true);
    expect(issues(schema.safeParse({ ...validProduct, id: "not-a-uuid" }))).toEqual(["id: Invalid uuid"]);
  });

  it("applies saveOptions.trim and saveOptions.validate", () => {
    expect(schema.parse({ ...validProduct, name: "  Desk  " }).name).toBe("Desk");
    expect(issues(schema.safeParse({ ...validProduct, name: " ab " }))).toEqual(["name: Name too short"]);
  });

  it("rejects an empty required field", () => {
    expect(issues(schema.safeParse({ ...validProduct, name: "   " }))).toContain("name: Name is required");
  });

  it("only accepts configured select options", () => {
    expect(issues(schema.safeParse({ ...validProduct, status: "archived" }))[0]).toMatch(/^status: Invalid enum value/);
  });

  it("requires non-nullable columns and accepts null for nullable ones", () => {
    const { is_active: _omitted, ...withoutActive } = validProduct;
    expect(issues(schema.safeParse(withoutActive))).toEqual(["is_active: Required"]);
    expect(schema.safeParse({ ...validProduct, price: null, launched_at: null }).success).toBe(true);
  });

  it("checks number ranges and string lengths against the column type", () => {
    expect(schema.safeParse({ ...validProduct, stock: 1.5 }).success).toBe(false);
    expect(schema.safeParse({ ...validProduct, stock: 2 ** 31 }).success).toBe(false);
    expect(schema.safeParse({ ...validProduct, warehouse: "AB" }).success).toBe(false);
    expect(schema.safeParse({ ...validProduct, sku: "x".repeat(256) }).success).toBe(false);
  });

  it("serialises jsonb values to JSON text", () => {
    expect(schema.parse({ ...validProduct, metadata: [1, { a: 2 }] }).metadata).toBe('[1,{"a":2}]');
  });
});

describe("generateUpdateSchema", () => {
  const schema = generateUpdateSchema(ProductEntity);

  it("accepts a partial body and drops the primary key", () => {
    expect(schema.parse({ id: UUID, stock: 5 })).toEqual({ stock: 5 });
  });

  it("still validates the fields that are sent", () => {
    expect(issues(schema.safeParse({ name: "ab" }))).toEqual(["name: Name too short"]);
  });

  it("rejects an update with nothing to change", () => {
    expect(issues(schema.safeParse({}))).toEqual([": Provide at least one field to update"]);
    expect(schema.safeParse({ id: UUID }).success).toBe(false);
  });
});

describe("generateFilterSchema", () => {
  const schema = generateFilterSchema(ProductEntity);

  it("coerces query-string values to column types", () => {
    expect(schema.parse({ is_active: "false", stock: "3", price: "9.5", name: "Desk" })).toEqual({
      is_active: false,
      stock: 3,
      price: 9.5,
      name: "Desk",
    });
  });

  it("rejects malformed values", () => {
    expect(schema.safeParse({ is_active: "yes" }).success).toBe(false);
    expect(schema.safeParse({ stock: "3; DROP TABLE products" }).success).toBe(false);
    expect(schema.safeParse({ id: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects keys that are not filterable columns", () => {
    expect(issues(schema.safeParse({ "1": "1 OR 1=1" }))).toEqual([": Unrecognized key(s) in object: '1'"]);
    expect(schema.safeParse({ metadata: "{}" }).success).toBe(false);
  });
});

describe("generateUpdateSchema with strict", () => {
  const schema = generateUpdateSchema(ProductEntity, { strict: true });

  it("rejects keys that are not columns instead of stripping them", () => {
    expect(issues(schema.safeParse({ stock: 1, colour: "red" }))).toEqual([
      ": Unrecognized key(s) in object: 'colour'",
    ]);
  });

  it("rejects the primary key, which can't change", () => {
    expect(schema.safeParse({ id: UUID, stock: 1 }).success).toBe(false);
  });
});

describe("generateWhereSchema", () => {
  const schema = generateWhereSchema(ProductEntity);

  it("takes typed JSON values, not query strings", () => {
    expect(schema.parse({ is_active: true, stock: 3 })).toEqual({ is_active: true, stock: 3 });
    expect(schema.safeParse({ stock: "3" }).success).toBe(false);
  });

  it("accepts null only for nullable columns", () => {
    expect(schema.safeParse({ price: null }).success).toBe(true);
    expect(schema.safeParse({ stock: null }).success).toBe(false);
  });

  it("leaves out jsonb columns and rejects unknown keys", () => {
    expect(Object.keys(schema.shape)).not.toContain("metadata");
    expect(schema.safeParse({ colour: "red" }).success).toBe(false);
  });
});

describe("generateIdSchema", () => {
  it("validates the primary key's column type", () => {
    const schema = generateIdSchema(ProductEntity);
    expect(schema.safeParse(UUID).success).toBe(true);
    expect(schema.safeParse("42").success).toBe(false);
  });
});

describe("describeField", () => {
  const field = (key: string) => ProductEntity.fields.find((f) => f.key === key)!;

  it("uses the label, then help text and the value format", () => {
    expect(describeField(field("name"))).toBe("Name");
    expect(describeField(field("launchedAt"))).toBe("Launched at: A date-time, such as 2025-01-31T09:30:00Z.");
    expect(
      describeField({ ...field("sku"), inputOptions: { type: "text", label: "SKU", helpText: "Stock code." } }),
    ).toBe("SKU: Stock code.");
  });
});
