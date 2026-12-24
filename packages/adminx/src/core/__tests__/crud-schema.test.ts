import { type IEntity, defineEntity, findEntityProblems } from "@/entities";
import { describe, expect, it } from "vitest";

import {
  CodeEntity,
  CounterEntity,
  EveryTypeEntity,
  PersonEntity,
  ProductEntity,
  SignupEntity,
  validProduct,
} from "../../__tests__/fixtures";
import {
  describeField,
  generateCreateSchema,
  generateEntitySchema,
  generateFilterSchema,
  generateGetQuerySchema,
  generateIdSchema,
  generateListQuerySchema,
  generateReadSchema,
  generateUpdateSchema,
  generateWhereSchema,
} from "../crud-schema";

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
    expect(issues(schema.safeParse({ ...validProduct, id: "not-a-uuid" }))).toEqual(["id: Invalid GUID"]);
    // Any 8-4-4-4-12 hex id, as Postgres accepts, not only RFC 9562 UUIDs.
    expect(schema.safeParse({ ...validProduct, id: "12345678-1234-1234-1234-123456789abc" }).success).toBe(true);
  });

  it("applies saveOptions.trim and saveOptions.validate", () => {
    expect(schema.parse({ ...validProduct, name: "  Desk  " }).name).toBe("Desk");
    expect(issues(schema.safeParse({ ...validProduct, name: " ab " }))).toEqual(["name: Name too short"]);
  });

  it("rejects an empty required field", () => {
    expect(issues(schema.safeParse({ ...validProduct, name: "   " }))).toContain("name: Name is required");
  });

  it("only accepts configured select options", () => {
    expect(issues(schema.safeParse({ ...validProduct, status: "archived" }))[0]).toMatch(/^status: Invalid option/);
  });

  it("requires non-nullable columns and accepts null for nullable ones", () => {
    const { is_active: _omitted, ...withoutActive } = validProduct;
    expect(issues(schema.safeParse(withoutActive))).toEqual([
      "is_active: Invalid input: expected boolean, received undefined",
    ]);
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

describe("rules in saveOptions", () => {
  const schema = generateCreateSchema(SignupEntity);
  const signup = { name: "Ada", email: "ada@example.com", seats: 2 };

  it("accept values that follow them, after trimming", () => {
    expect(schema.parse({ ...signup, name: " Al ", website: "https://example.com", code: "AB-1" })).toEqual({
      ...signup,
      name: "Al",
      website: "https://example.com",
      code: "AB-1",
    });
    expect(schema.safeParse({ ...signup, website: null, code: null }).success).toBe(true);
  });

  it("refuse the others, naming each field and what it needs", () => {
    const bad = { name: " A ", email: "ada", website: "javascript:alert(1)", seats: 9, code: "abc" };
    expect(issues(schema.safeParse(bad))).toEqual([
      "name: Name must be at least 2 characters long",
      "email: Email must be an email address, such as ada@example.com",
      "website: Website must be a web address, such as https://example.com",
      "seats: Seats must be at most 8",
      "code: Use a code like AB-12",
    ]);
  });

  it("run before saveOptions.validate, which gets only values that follow them", () => {
    const seen: unknown[] = [];
    const validate = (value: number) => {
      seen.push(value);
      return value === 7 ? { error: "Seven is taken" } : undefined;
    };
    const withValidate = generateCreateSchema({
      ...SignupEntity,
      fields: SignupEntity.fields.map((field) =>
        field.key === "seats" ? { ...field, saveOptions: { ...field.saveOptions, validate } } : field,
      ),
    });
    expect(issues(withValidate.safeParse({ ...signup, seats: 1 }))).toEqual(["seats: Seats must be at least 2"]);
    expect(issues(withValidate.safeParse({ ...signup, seats: 7 }))).toEqual(["seats: Seven is taken"]);
    expect(seen).toEqual([7]);
  });

  it("apply to updates, and not to filters, which may look for older values", () => {
    expect(issues(generateUpdateSchema(SignupEntity).safeParse({ seats: 1 }))).toEqual([
      "seats: Seats must be at least 2",
    ]);
    expect(generateFilterSchema(SignupEntity).safeParse({ seats: "1", email: "ada" }).success).toBe(true);
    expect(generateWhereSchema(SignupEntity).safeParse({ seats: { lt: 1 }, code: "abc" }).success).toBe(true);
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
    expect(issues(schema.safeParse({ ...validProduct, formats: ["vinyl"] }))[0]).toMatch(/^formats\.0: Invalid option/);
    expect(issues(schema.safeParse({ ...validProduct, formats: '["ebook"]' }))).toEqual([
      "formats: Invalid input: expected array, received string",
    ]);
    expect(issues(schema.safeParse(validProduct))).toEqual([
      "formats: Invalid input: expected array, received undefined",
    ]);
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
    const problems = (field: typeof formats) => findEntityProblems([broken(field)]).map(({ message }) => message);
    expect(problems({ ...formats, dbConfig: { columnName: "formats", type: "text" } })).toEqual([
      "a multi-select input sends a list, and a text column takes text. Use textarea or select, or make the column jsonb.",
    ]);
    expect(problems({ ...formats, inputOptions: { ...formats.inputOptions, selectOptions: [] } })).toEqual([
      'a multi-select needs options, such as [{ "label": "To do", "value": "todo" }]',
    ]);
    expect(problems(formats)).toEqual([]);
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

/** ProductEntity with a multi-select, which keeps a list of options in a jsonb column. */
const Tagged = {
  ...ProductEntity,
  fields: [
    ...ProductEntity.fields,
    {
      key: "tags",
      dbConfig: { columnName: "tags", type: "jsonb" as const },
      inputOptions: {
        type: "multi-select" as const,
        label: "Tags",
        selectOptions: [
          { label: "New", value: "new" },
          { label: "Sale", value: "sale" },
        ],
      },
    },
  ],
};

describe("generateFilterSchema", () => {
  const schema = generateFilterSchema(ProductEntity);

  it("reads a bare value as an exact match, coerced to the column type", () => {
    expect(schema.parse({ is_active: "false", stock: "3", price: "9.5", name: "Desk" })).toEqual({
      name: { eq: "Desk" },
      stock: { eq: 3 },
      price: { eq: 9.5 },
      is_active: { eq: false },
    });
  });

  it("reads operators in brackets, as Express parses them into objects", () => {
    const query = {
      stock: { gte: "3", lt: "10" },
      status: { in: "draft, live" },
      name: { contains: "desk" },
      price: { ne: "9.5", null: "false" },
      launched_at: { gte: "2025-01-01" },
    };
    expect(schema.parse(query)).toEqual({
      name: { contains: "desk" },
      status: { in: ["draft", "live"] },
      stock: { gte: 3, lt: 10 },
      price: { ne: 9.5, null: false },
      launched_at: { gte: "2025-01-01" },
    });
  });

  it("takes a list as values separated by commas, or as the parameter repeated", () => {
    expect(schema.parse({ stock: { in: "1,2" } })).toEqual({ stock: { in: [1, 2] } });
    expect(schema.parse({ sku: { in: ["A,1", "B"] } })).toEqual({ sku: { in: ["A,1", "B"] } });
    expect(schema.safeParse({ stock: { in: Array(101).fill("1").join(",") } }).success).toBe(false);
  });

  it("names the operator and the value that's wrong", () => {
    expect(issues(schema.safeParse({ stock: { gte: "many" } }))).toEqual(["stock.gte: Expected an integer"]);
    expect(issues(schema.safeParse({ stock: { in: "1,x" } }))).toEqual(["stock.in.1: Expected an integer"]);
    expect(issues(schema.safeParse({ stock: "x" }))).toEqual(["stock.eq: Expected an integer"]);
  });

  it("refuses an operator the column doesn't support, naming the ones it does", () => {
    expect(issues(schema.safeParse({ is_active: { gt: "true" } }))).toEqual([
      `is_active: Can't filter with "gt" here. This column's operators: eq, ne`,
    ]);
    expect(issues(schema.safeParse({ stock: { null: "true", like: "3" } }))).toEqual([
      `stock: Can't filter with "null", "like" here. This column's operators: eq, ne, gt, gte, lt, lte, in`,
    ]);
  });

  it("drops empty contains text, which matches every row", () => {
    expect(schema.parse({ name: { contains: "" } })).toEqual({ name: { contains: undefined } });
  });

  it("filters a multi-select by the options its list includes", () => {
    const tagged = generateFilterSchema(Tagged);
    expect(tagged.parse({ tags: "new,sale" })).toEqual({ tags: { has: ["new", "sale"] } });
    expect(tagged.parse({ tags: { has: "sale" } })).toEqual({ tags: { has: ["sale"] } });
    expect(issues(tagged.safeParse({ tags: { has: "old" } }))).toEqual([
      'tags.has.0: Invalid option: expected one of "new"|"sale"',
    ]);
  });

  it("filters other jsonb columns by null only", () => {
    expect(schema.parse({ metadata: { null: "true" } })).toEqual({ metadata: { null: true } });
    expect(schema.safeParse({ metadata: "{}" }).success).toBe(false);
  });

  it("rejects malformed values", () => {
    expect(schema.safeParse({ is_active: "yes" }).success).toBe(false);
    expect(schema.safeParse({ stock: "3; DROP TABLE products" }).success).toBe(false);
    expect(schema.safeParse({ id: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects keys that are not columns", () => {
    expect(issues(schema.safeParse({ "1": "1 OR 1=1" }))).toEqual([': Unrecognized key: "1"']);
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
    expect(schema.parse({ page: "3", pageSize: "100", stock: "3" })).toEqual({
      page: 3,
      pageSize: 100,
      stock: { eq: 3 },
    });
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
      ': Unrecognized key: "search"',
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
    expect(issues(schema.safeParse({ limit: "10" }))).toEqual([': Unrecognized key: "limit"']);
  });

  describe("with records to refer to", () => {
    const people = generateListQuerySchema(PersonEntity, [PersonEntity, CodeEntity]);
    const { search, sort } = people.shape;

    it("includes the records it's asked for, by name, and no others", () => {
      expect(people.parse({ include: "manager, badge_record" }).include).toEqual(["manager", "badge_record"]);
      expect(people.parse({ include: ["manager", "badge_record"] }).include).toEqual(["manager", "badge_record"]);
      expect(people.parse({ include: "" }).include).toEqual([]);
      expect(issues(people.safeParse({ include: "manager,manager_id" }))).toEqual([
        'include.1: Invalid option: expected one of "manager"|"badge_record"',
      ]);
      expect(issues(schema.safeParse({ include: "manager" }))).toEqual([': Unrecognized key: "include"']);
    });

    it("sorts by the names of records, but not of those that have none", () => {
      expect(people.parse({ sort: "-manager,badge" }).sort).toEqual([
        { column: "manager", descending: true },
        { column: "badge" },
      ]);
      expect(sort.description).toContain("Records it refers to, which sort by their names: manager, badge_record.");
      const Click = defineEntity({
        key: "clicks",
        fields: [{ key: "counterId", dbConfig: { type: "integer", references: "counters" } }],
      });
      const clicks = generateListQuerySchema(Click, [Click, CounterEntity]);
      expect(issues(clicks.safeParse({ sort: "counter" }))).toEqual([
        'sort: Can\'t sort by "counter". Sortable columns: id, counter_id',
      ]);
      expect(clicks.parse({ sort: "counter_id", include: "counter" }).include).toEqual(["counter"]);
      expect(clicks.shape).not.toHaveProperty("search");
    });

    it("searches in names, also when the entity has no text of its own", () => {
      expect(search.description).toBe(
        "Case-insensitive text that one of these columns must contain: first_name, last_name, badge; or the name of one of these records must contain: manager, badge_record. Empty text matches every row.",
      );
      const Shift = defineEntity({
        key: "shifts",
        fields: [{ key: "personId", dbConfig: { type: "uuid", references: "people" } }],
      });
      const shifts = generateListQuerySchema(Shift, [Shift, PersonEntity, CodeEntity]);
      expect(shifts.parse({ search: "ada" }).search).toBe("ada");
      expect(shifts.shape.search.description).toContain(
        "text that the name of one of these records must contain: person.",
      );
    });
  });
});

describe("generateUpdateSchema with strict", () => {
  const schema = generateUpdateSchema(ProductEntity, { strict: true });

  it("rejects keys that are not columns instead of stripping them", () => {
    expect(issues(schema.safeParse({ stock: 1, colour: "red" }))).toEqual([': Unrecognized key: "colour"']);
  });

  it("rejects the primary key, which can't change", () => {
    expect(schema.safeParse({ id: UUID, stock: 1 }).success).toBe(false);
  });
});

describe("generateWhereSchema", () => {
  const schema = generateWhereSchema(ProductEntity);

  it("takes typed JSON values, not query strings", () => {
    expect(schema.parse({ is_active: true, stock: 3 })).toEqual({ stock: { eq: 3 }, is_active: { eq: true } });
    expect(schema.safeParse({ stock: "3" }).success).toBe(false);
  });

  it("takes operators with typed values", () => {
    expect(schema.parse({ stock: { gte: 3, lt: 10 }, status: { in: ["draft"] }, price: { ne: null } })).toEqual({
      status: { in: ["draft"] },
      stock: { gte: 3, lt: 10 },
      price: { ne: null },
    });
    expect(issues(schema.safeParse({ stock: { gte: "3" } }))).toEqual([
      "stock.gte: Invalid input: expected number, received string",
    ]);
    expect(issues(schema.safeParse({ status: { in: ["gone"] } }))).toEqual([
      'status.in.0: Invalid option: expected one of "draft"|"live"',
    ]);
  });

  it("accepts null only for nullable columns", () => {
    expect(schema.safeParse({ price: null }).success).toBe(true);
    expect(schema.safeParse({ stock: null }).success).toBe(false);
    expect(schema.safeParse({ stock: { null: true } }).success).toBe(false);
  });

  it("takes only null on jsonb columns, has on a multi-select, and rejects unknown keys", () => {
    expect(schema.safeParse({ metadata: { null: false } }).success).toBe(true);
    expect(schema.safeParse({ metadata: { eq: {} } }).success).toBe(false);
    expect(generateWhereSchema(Tagged).parse({ tags: ["new"] })).toEqual({ tags: { has: ["new"] } });
    expect(schema.safeParse({ colour: "red" }).success).toBe(false);
  });

  it("matches NULL with a bare null in every nullable column, jsonb columns included", () => {
    const nullableTags = {
      ...Tagged,
      fields: Tagged.fields.map((field) =>
        field.key === "tags" ? { ...field, dbConfig: { ...field.dbConfig, nullable: true } } : field,
      ),
    };
    expect(schema.parse({ price: null, metadata: null })).toEqual({ price: { eq: null }, metadata: { null: true } });
    expect(generateWhereSchema(nullableTags).parse({ tags: null })).toEqual({ tags: { null: true } });
    expect(generateWhereSchema(Tagged).safeParse({ tags: null }).success).toBe(false);
  });
});

describe("generateReadSchema", () => {
  const entities = [PersonEntity, CodeEntity];
  const person = {
    id: UUID,
    first_name: "Ada",
    last_name: null,
    manager_id: UUID,
    badge: "A-1",
  };

  it("adds the records that a read can include, which are null when the row refers to none", () => {
    const schema = generateReadSchema(PersonEntity, entities);
    expect(schema.safeParse(person).success).toBe(true);
    const badge_record = { id: "A-1", meaning: "Engineering" };
    expect(schema.safeParse({ ...person, manager: null, badge_record }).success).toBe(true);
    expect(issues(schema.safeParse({ ...person, manager: { id: UUID }, badge_record: UUID }))).toEqual([
      "manager.first_name: Invalid input: expected string, received undefined",
      "manager.last_name: Invalid input: expected string, received undefined",
      "manager.manager_id: Invalid input: expected string, received undefined",
      "manager.badge: Invalid input: expected string, received undefined",
      "badge_record: Invalid input: expected object, received string",
    ]);
  });

  it("is the entity's own schema when it refers to nothing", () => {
    expect(Object.keys(generateReadSchema(CodeEntity, entities).shape)).toEqual(["id", "meaning"]);
  });
});

describe("generateGetQuerySchema", () => {
  it("takes include, and ignores other parameters as it always has", () => {
    const schema = generateGetQuerySchema(PersonEntity, [PersonEntity, CodeEntity]);
    expect(schema.parse({ include: "manager", verbose: "1" })).toEqual({ include: ["manager"] });
    expect(schema.parse({})).toEqual({});
    expect(schema.safeParse({ include: "boss" }).success).toBe(false);
    expect(generateGetQuerySchema(CodeEntity, [CodeEntity]).parse({ include: "manager" })).toEqual({});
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
  it("says whose id a field holds, where the other entities are known", () => {
    const managerId = PersonEntity.fields.find(({ key }) => key === "managerId")!;
    expect(describeField(managerId, [PersonEntity])).toBe("Manager: The id of a record in people.");
    expect(describeField(managerId)).toBe("Manager");
    const helpText = "Who approves their leave";
    const helped = { ...managerId, inputOptions: { ...managerId.inputOptions, helpText } };
    expect(describeField(helped, [PersonEntity])).toBe(
      "Manager: Who approves their leave. The id of a record in people.",
    );
  });

  const field = (key: string) => ProductEntity.fields.find((f) => f.key === key)!;

  it("uses the label, then help text and the value format", () => {
    expect(describeField(field("name"))).toBe("Name");
    expect(describeField(field("launchedAt"))).toBe("Launched at: A date-time, such as 2025-01-31T09:30:00Z.");
    expect(
      describeField({ ...field("sku"), inputOptions: { type: "text", label: "SKU", helpText: "Stock code." } }),
    ).toBe("SKU: Stock code.");
  });
});

describe("dates and timestamps", () => {
  const update = generateUpdateSchema(EveryTypeEntity);
  const filter = generateFilterSchema(EveryTypeEntity);
  const where = generateWhereSchema(EveryTypeEntity);
  const DATE = "Invalid date. Use YYYY-MM-DD, such as 2025-01-31";
  const DATE_TIME =
    "Invalid date-time. Use ISO 8601, such as 2025-01-31T09:30:00Z, 2025-01-31T09:30:00+05:45 or 2025-01-31";

  it.each(["2024-01-02", "2024-02-29"])("takes the date %s", (value) => {
    expect(update.parse({ due_on: value })).toEqual({ due_on: value });
    expect(filter.parse({ due_on: { gte: value } })).toEqual({ due_on: { gte: value } });
    expect(where.parse({ due_on: value })).toEqual({ due_on: { eq: value } });
  });

  it.each(["01/02/2024", "24/12/2026", "2024-02-30", "2023-02-29", "2024 (junk)", "pwn 1", "2026", "2024-1-2"])(
    "refuses the date %s, naming the format, in bodies, filters and MCP filters",
    (value) => {
      expect(issues(update.safeParse({ due_on: value }))).toEqual([`due_on: ${DATE}`]);
      expect(issues(filter.safeParse({ due_on: { gte: value } }))).toEqual([`due_on.gte: ${DATE}`]);
      expect(issues(where.safeParse({ due_on: value }))).not.toEqual([]);
    },
  );

  it.each([
    "2025-01-31T09:30:00Z",
    "2025-01-31T09:30:00.123Z",
    "2025-01-31T09:30:00+05:45",
    "2025-01-31T09:30:00",
    "2025-01-31T09:30",
    "2025-01-31T09:30Z",
    "2025-01-31T09:30+05:45",
    "2025-01-31",
  ])("takes the date-time %s", (value) => {
    expect(update.parse({ starts_at: value, happened_at: value })).toEqual({ starts_at: value, happened_at: value });
    expect(filter.parse({ happened_at: { lt: value } })).toEqual({ happened_at: { lt: value } });
  });

  it.each(["01/02/2024 09:30", "2025-01-31 09:30:00", "2024-02-30T00:00:00Z", "2025-01-31T24:00:00", "2025-01-31T09"])(
    "refuses the date-time %s, naming the format",
    (value) => {
      expect(issues(update.safeParse({ starts_at: value, happened_at: value }))).toEqual([
        `starts_at: ${DATE_TIME}`,
        `happened_at: ${DATE_TIME}`,
      ]);
      expect(issues(filter.safeParse({ happened_at: { lt: value } }))).toEqual([`happened_at.lt: ${DATE_TIME}`]);
    },
  );
});
