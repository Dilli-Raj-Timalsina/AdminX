import type { IEntity } from "@adminx/entities";
import { describe, expect, it } from "vitest";

import { ProductEntity, validProduct } from "../../__tests__/fixtures";
import { assertValidEntities } from "../entity-utils";
import {
  describeField,
  generateCreateSchema,
  generateEntitySchema,
  generateFilterSchema,
  generateIdSchema,
  generateListQuerySchema,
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

  it("gives saveOptions.validate the parsed jsonb value, not JSON text", () => {
    const listOnly: IEntity = {
      ...ProductEntity,
      fields: ProductEntity.fields.map((field) =>
        field.key === "metadata"
          ? {
              ...field,
              saveOptions: { validate: (value) => (Array.isArray(value) ? undefined : { error: "Not a list" }) },
            }
          : field,
      ),
    };
    const listSchema = generateCreateSchema(listOnly);
    expect(listSchema.parse({ ...validProduct, metadata: [1] }).metadata).toBe("[1]");
    expect(issues(listSchema.safeParse({ ...validProduct, metadata: { a: 1 } }))).toEqual(["metadata: Not a list"]);
  });
});

describe("multi-select fields", () => {
  const withFormats = (required?: boolean): IEntity => ({
    ...ProductEntity,
    fields: [
      ...ProductEntity.fields,
      {
        key: "formats",
        dbConfig: { columnName: "formats", type: "jsonb" },
        inputOptions: {
          type: "multi-select",
          label: "Formats",
          required,
          selectOptions: [
            { label: "Hardcover", value: "hardcover" },
            { label: "E-book", value: "ebook" },
          ],
        },
      },
    ],
  });
  const schema = generateCreateSchema(withFormats());

  it("takes a list of the options, keeps each once, and stores it as JSON text", () => {
    const parse = (formats: unknown) => schema.parse({ ...validProduct, formats }).formats;
    expect(parse(["ebook", "hardcover", "ebook"])).toBe('["ebook","hardcover"]');
    expect(parse([])).toBe("[]");
  });

  it("rejects values that aren't options, and anything but a list", () => {
    expect(issues(schema.safeParse({ ...validProduct, formats: ["vinyl"] }))[0]).toMatch(
      /^formats\.0: Invalid enum value/,
    );
    expect(issues(schema.safeParse({ ...validProduct, formats: '["ebook"]' }))).toEqual([
      "formats: Expected array, received string",
    ]);
    expect(issues(schema.safeParse(validProduct))).toEqual(["formats: Required"]);
  });

  it("needs at least one option when the field is required", () => {
    const required = generateCreateSchema(withFormats(true));
    expect(issues(required.safeParse({ ...validProduct, formats: [] }))).toEqual([
      "formats: Choose at least one option",
    ]);
    expect(required.safeParse({ ...validProduct, formats: ["ebook"] }).success).toBe(true);
  });

  it("is refused at boot without a jsonb column and options", () => {
    const [formats] = withFormats().fields.slice(-1);
    const broken = (field: typeof formats): IEntity => ({ ...ProductEntity, fields: [...ProductEntity.fields, field] });
    const message = 'uses a multi-select input on "formats", which needs a jsonb column and selectOptions';
    expect(() =>
      assertValidEntities([broken({ ...formats, dbConfig: { columnName: "formats", type: "text" } })]),
    ).toThrow(message);
    expect(() =>
      assertValidEntities([broken({ ...formats, inputOptions: { ...formats.inputOptions, selectOptions: [] } })]),
    ).toThrow(message);
    expect(() => assertValidEntities([withFormats()])).not.toThrow();
  });

  it("describes the value as a list of the options, not any JSON", () => {
    const [formats] = withFormats().fields.slice(-1);
    expect(describeField(formats)).toBe("Formats: A list of the options, each at most once.");
  });

  it("documents the stored value as a list of the options", () => {
    const { formats } = generateEntitySchema(withFormats()).shape;
    expect(formats.safeParse(["ebook"]).success).toBe(true);
    expect(formats.safeParse(["vinyl"]).success).toBe(false);
    expect(formats.safeParse("ebook").success).toBe(false);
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

describe("generateListQuerySchema", () => {
  const schema = generateListQuerySchema(ProductEntity);
  const withoutTextColumns = {
    ...ProductEntity,
    fields: ProductEntity.fields.filter((field) => !["char", "varchar", "text"].includes(field.dbConfig.type)),
  };

  it("defaults to the first page of 25 rows", () => {
    expect(schema.parse({})).toEqual({ page: 1, pageSize: 25 });
  });

  it("coerces the page parameters and keeps the column filters", () => {
    expect(schema.parse({ page: "3", pageSize: "100", stock: "3" })).toEqual({ page: 3, pageSize: 100, stock: 3 });
  });

  it("rejects pages below 1, fractions, and page sizes above 100", () => {
    expect(schema.safeParse({ page: "0" }).success).toBe(false);
    expect(schema.safeParse({ page: "two" }).success).toBe(false);
    expect(schema.safeParse({ page: "1.5" }).success).toBe(false);
    expect(schema.safeParse({ pageSize: "101" }).success).toBe(false);
  });

  it("parses sort into keys, descending where a column starts with -", () => {
    expect(schema.parse({ sort: "-stock, name" }).sort).toEqual([
      { column: "stock", descending: true },
      { column: "name" },
    ]);
    expect(schema.parse({ sort: "" }).sort).toEqual([]);
  });

  it("rejects sorting by unknown or jsonb columns, or by too many", () => {
    expect(issues(schema.safeParse({ sort: "colour" }))).toEqual([
      'sort: Can\'t sort by "colour". Sortable columns: id, name, sku, warehouse, status, stock, price, is_active, launched_at',
    ]);
    expect(schema.safeParse({ sort: "-metadata" }).success).toBe(false);
    expect(issues(schema.safeParse({ sort: "id,name,sku,warehouse,status,stock" }))).toEqual([
      "sort: Sort by at most 5 columns",
    ]);
  });

  it("trims the search text, ignores an empty one, and rejects a long one", () => {
    expect(schema.parse({ search: "  desk " }).search).toBe("desk");
    expect(schema.parse({ search: "   " })).toEqual({ page: 1, pageSize: 25, search: undefined });
    expect(schema.safeParse({ search: "x".repeat(201) }).success).toBe(false);
  });

  it("offers search only when the entity has text columns", () => {
    expect(issues(generateListQuerySchema(withoutTextColumns).safeParse({ search: "desk" }))).toEqual([
      ": Unrecognized key(s) in object: 'search'",
    ]);
  });

  it("reads a column named like a list parameter as the list parameter", () => {
    const withPageColumn = {
      ...ProductEntity,
      fields: [
        ...ProductEntity.fields,
        {
          key: "page",
          dbConfig: { columnName: "page", type: "integer" as const },
          inputOptions: { type: "number" as const, label: "Page" },
        },
      ],
    };
    expect(generateListQuerySchema(withPageColumn).parse({ page: "2" })).toEqual({ page: 2, pageSize: 25 });
  });

  it("rejects unknown parameters", () => {
    expect(issues(schema.safeParse({ limit: "10" }))).toEqual([": Unrecognized key(s) in object: 'limit'"]);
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
