import { type IEntity, defineEntity } from "adminxjs/entities";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type EntityField,
  buildFormSchema,
  initialFormValues,
  isEditable,
  isShownInForm,
  takesTime,
  toInputValue,
} from "@/lib/entity-form";

type FieldInit = Parameters<typeof defineEntity>[0]["fields"][number];

/** An entity with the given fields, resolved with defineEntity as the server does. */
const entityOf = (...fields: FieldInit[]): IEntity => defineEntity({ key: "things", fields });

const fieldOf = (field: FieldInit): EntityField => entityOf(field).fields.find((f) => f.key === field.key)!;

/** Runs the form's schema on one field's input value. */
const parse = (field: FieldInit, value: unknown) =>
  buildFormSchema(entityOf(field)).safeParse({ [fieldOf(field).dbConfig.columnName]: value });

const message = (result: ReturnType<typeof parse>) => (result.success ? undefined : result.error.issues[0]?.message);
/** The converted value of the only field the schema checked. */
const parsed = (result: ReturnType<typeof parse>, _key: string) => {
  if (!result.success) throw new Error(result.error.issues[0]?.message);
  return Object.values(result.data as Record<string, unknown>)[0];
};

const options = [
  { label: "One", value: "one" },
  { label: "Two", value: "two" },
];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toInputValue", () => {
  it("text: empty values become empty text, others are stringified", () => {
    const field = fieldOf({ key: "name", dbConfig: { type: "varchar" } });
    expect(toInputValue(field, null)).toBe("");
    expect(toInputValue(field, undefined)).toBe("");
    expect(toInputValue(field, "Ada")).toBe("Ada");
  });

  it("textarea and uuid keep their text", () => {
    expect(toInputValue(fieldOf({ key: "bio", dbConfig: { type: "text" } }), "long\ntext")).toBe("long\ntext");
    const id = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
    expect(toInputValue(fieldOf({ key: "ownerId", dbConfig: { type: "uuid" } }), id)).toBe(id);
  });

  it("number: stringifies, keeping zero", () => {
    const field = fieldOf({ key: "stock", dbConfig: { type: "integer" } });
    expect(toInputValue(field, 0)).toBe("0");
    expect(toInputValue(field, 42)).toBe("42");
    expect(toInputValue(field, null)).toBe("");
  });

  it("checkbox: only true is checked", () => {
    const field = fieldOf({ key: "active", dbConfig: { type: "boolean" } });
    expect(toInputValue(field, true)).toBe(true);
    expect(toInputValue(field, false)).toBe(false);
    expect(toInputValue(field, null)).toBe(false);
    expect(toInputValue(field, "true")).toBe(false);
  });

  it("select: the stored value as text", () => {
    const field = fieldOf({
      key: "status",
      dbConfig: { type: "varchar", nullable: true },
      inputOptions: { selectOptions: options },
    });
    expect(toInputValue(field, "one")).toBe("one");
    expect(toInputValue(field, null)).toBe("");
  });

  it("multi-select: a list of strings, empty when not a list", () => {
    const field = fieldOf({
      key: "tags",
      dbConfig: { type: "jsonb" },
      inputOptions: { type: "multi-select", selectOptions: options },
    });
    expect(toInputValue(field, ["one", "two"])).toEqual(["one", "two"]);
    expect(toInputValue(field, [1])).toEqual(["1"]);
    expect(toInputValue(field, null)).toEqual([]);
    expect(toInputValue(field, "one")).toEqual([]);
  });

  it("json: pretty-printed, empty for null", () => {
    const field = fieldOf({ key: "meta", dbConfig: { type: "jsonb", nullable: true } });
    expect(toInputValue(field, { a: 1 })).toBe('{\n  "a": 1\n}');
    expect(toInputValue(field, null)).toBe("");
    expect(toInputValue(field, 0)).toBe("0");
  });

  it("date: YYYY-MM-DD stays as it is, with no time zone shift", () => {
    const field = fieldOf({ key: "dueOn", dbConfig: { type: "date" } });
    expect(toInputValue(field, "2024-02-29")).toBe("2024-02-29");
    expect(toInputValue(field, "")).toBe("");
    expect(toInputValue(field, null)).toBe("");
    expect(toInputValue(field, "not a date")).toBe("");
  });

  it("date: a full timestamp on a date column becomes a local date", () => {
    const field = fieldOf({ key: "dueOn", dbConfig: { type: "date" } });
    const local = new Date(2024, 4, 6, 12, 0);
    expect(toInputValue(field, local.toISOString())).toBe("2024-05-06");
  });

  it("timestamptz: a local date and time to the minute", () => {
    const field = fieldOf({ key: "seenAt", dbConfig: { type: "timestamptz" } });
    expect(takesTime(field)).toBe(true);
    const local = new Date(2024, 0, 2, 3, 4, 59);
    expect(toInputValue(field, local.toISOString())).toBe("2024-01-02T03:04");
    expect(toInputValue(field, "garbage")).toBe("");
  });

  it.each(["UTC", "Asia/Kathmandu", "America/New_York"])("timestamp: the time as it's stored, in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    const field = fieldOf({ key: "startsAt", dbConfig: { type: "timestamp" } });
    expect(takesTime(field)).toBe(true);
    expect(toInputValue(field, "2024-01-02T03:04:59")).toBe("2024-01-02T03:04");
    expect(toInputValue(field, "2024-01-02T03:04:59.123456")).toBe("2024-01-02T03:04");
    // New York's clocks skipped this time.
    expect(toInputValue(field, "2024-03-10T02:30:00")).toBe("2024-03-10T02:30");
    // As in a filter from a link: Postgres drops the offset, and takes a date alone as midnight.
    expect(toInputValue(field, "2024-01-02T03:04:59-05:00")).toBe("2024-01-02T03:04");
    expect(toInputValue(field, "2024-01-02")).toBe("2024-01-02T00:00");
    expect(toInputValue(field, "infinity")).toBe("");
  });
});

describe("isShownInForm and isEditable", () => {
  const hidden = fieldOf({ key: "secret", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } });
  const readOnly = fieldOf({ key: "ref", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } });
  const plain = fieldOf({ key: "name", dbConfig: { type: "varchar" } });

  it("hides hidden fields in both modes", () => {
    expect(isShownInForm(hidden, "create")).toBe(false);
    expect(isShownInForm(hidden, "edit")).toBe(false);
  });

  it("shows read-only fields only when editing", () => {
    expect(isShownInForm(readOnly, "create")).toBe(false);
    expect(isShownInForm(readOnly, "edit")).toBe(true);
    expect(isEditable(readOnly)).toBe(false);
  });

  it("shows plain fields always", () => {
    expect(isShownInForm(plain, "create")).toBe(true);
    expect(isEditable(plain)).toBe(true);
  });
});

describe("initialFormValues", () => {
  const entity = entityOf(
    { key: "name", dbConfig: { type: "varchar" } },
    { key: "active", dbConfig: { type: "boolean" } },
    { key: "tags", dbConfig: { type: "jsonb" }, inputOptions: { type: "multi-select", selectOptions: options } },
    { key: "ref", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
  );

  it("starts a create form empty, without read-only fields", () => {
    expect(initialFormValues(entity, "create")).toEqual({ name: "", active: false, tags: [] });
  });

  it("starts a create form with the defaults, and leaves an edit form's empty values alone", () => {
    const withDefaults = entityOf(
      { key: "name", dbConfig: { type: "varchar", default: "New" } },
      { key: "active", dbConfig: { type: "boolean", default: true } },
      {
        key: "tags",
        dbConfig: { type: "jsonb", default: ["one"] },
        inputOptions: { type: "multi-select", selectOptions: options },
      },
      { key: "stars", dbConfig: { type: "smallint", nullable: true, default: 0 } },
      { key: "day", dbConfig: { type: "date", nullable: true, default: "2026-01-31" } },
      { key: "ref", dbConfig: { type: "varchar", default: "r-1" }, inputOptions: { readOnly: true } },
    );
    const values = { name: "New", active: true, tags: ["one"], stars: "0", day: "2026-01-31" };
    expect(initialFormValues(withDefaults, "create")).toEqual(values);
    // What a new record gets is what the form shows, so the values it sends are the defaults.
    expect(buildFormSchema(withDefaults).parse(values)).toEqual({ ...values, stars: 0 });
    const empty = { id: "7", name: "Ada", active: false, tags: [], stars: null, day: null, ref: "r-2" };
    expect(initialFormValues(withDefaults, "edit", empty)).toEqual({ ...empty, stars: "", day: "" });
  });

  it("starts an edit form from the record, with read-only fields", () => {
    const record = { id: "7", name: "Ada", active: true, tags: ["one"], ref: "r-1" };
    expect(initialFormValues(entity, "edit", record)).toEqual(record);
  });
});

describe("buildFormSchema", () => {
  it("leaves out read-only and hidden fields", () => {
    const schema = buildFormSchema(
      entityOf(
        { key: "name", dbConfig: { type: "varchar" } },
        { key: "ref", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
        { key: "secret", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
      ),
    );
    expect(Object.keys(schema.shape)).toEqual(["name"]);
  });

  describe("text", () => {
    const field: FieldInit = { key: "name", dbConfig: { type: "varchar" }, inputOptions: { label: "Name" } };

    it("accepts empty text when not required", () => {
      expect(parsed(parse(field, ""), "name")).toBe("");
    });

    it("rejects empty text when required", () => {
      const required = { ...field, inputOptions: { label: "Name", required: true } };
      expect(message(parse(required, ""))).toBe("Name is required");
    });

    it("makes empty text null when nullable", () => {
      expect(parsed(parse({ ...field, dbConfig: { type: "varchar", nullable: true } }, ""), "name")).toBeNull();
    });

    it("trims when saveOptions.trim is set, and a blank required value fails", () => {
      const trimmed = { ...field, inputOptions: { label: "Name", required: true }, saveOptions: { trim: true } };
      expect(parsed(parse(trimmed, "  Ada  "), "name")).toBe("Ada");
      expect(message(parse(trimmed, "   "))).toBe("Name is required");
    });

    it("limits varchar to 255 characters", () => {
      expect(parse(field, "a".repeat(255)).success).toBe(true);
      expect(message(parse(field, "a".repeat(256)))).toBe("Name can be at most 255 characters");
    });

    it("limits char to 1 character", () => {
      const char: FieldInit = { key: "grade", dbConfig: { type: "char" }, inputOptions: { label: "Grade" } };
      expect(parse(char, "A").success).toBe(true);
      expect(message(parse(char, "AB"))).toBe("Grade can be at most 1 character");
    });

    it("has no limit on text columns", () => {
      expect(parse({ key: "bio", dbConfig: { type: "text" } }, "a".repeat(10_000)).success).toBe(true);
    });
  });

  describe("number", () => {
    const integer: FieldInit = { key: "stock", dbConfig: { type: "integer" }, inputOptions: { label: "Stock" } };

    it("converts text to a number", () => {
      expect(parsed(parse(integer, "12"), "stock")).toBe(12);
      expect(parsed(parse(integer, "0"), "stock")).toBe(0);
      expect(parsed(parse(integer, "-5"), "stock")).toBe(-5);
    });

    it("takes the edges of the integer range and rejects one past them", () => {
      expect(parsed(parse(integer, "2147483647"), "stock")).toBe(2_147_483_647);
      expect(parsed(parse(integer, "-2147483648"), "stock")).toBe(-2_147_483_648);
      expect(message(parse(integer, "2147483648"))).toMatch(/^Enter a number from -2,147,483,648 to 2,147,483,647$/);
      expect(message(parse(integer, "-2147483649"))).toMatch(/^Enter a number from /);
    });

    it("takes the edges of the smallint range and rejects one past them", () => {
      const small: FieldInit = { key: "rank", dbConfig: { type: "smallint" } };
      expect(parsed(parse(small, "32767"), "rank")).toBe(32_767);
      expect(parsed(parse(small, "-32768"), "rank")).toBe(-32_768);
      expect(message(parse(small, "32768"))).toMatch(/^Enter a number from /);
      expect(message(parse(small, "-32769"))).toMatch(/^Enter a number from /);
    });

    it("rejects decimals for whole-number columns, accepts them for float", () => {
      expect(message(parse(integer, "1.5"))).toBe("Enter a whole number");
      expect(parsed(parse({ key: "price", dbConfig: { type: "float" } }, "19.99"), "price")).toBe(19.99);
    });

    it("rejects text and non-finite numbers", () => {
      expect(message(parse(integer, "abc"))).toBe("Enter a number");
      expect(message(parse({ key: "price", dbConfig: { type: "float" } }, "Infinity"))).toBe("Enter a number");
    });

    it("rejects empty input when required, and makes it null when nullable", () => {
      expect(message(parse(integer, ""))).toBe("Stock is required");
      expect(message(parse(integer, "   "))).toBe("Stock is required");
      expect(parsed(parse({ ...integer, dbConfig: { type: "integer", nullable: true } }, ""), "stock")).toBeNull();
    });
  });

  describe("rules", () => {
    const field = (type: "varchar" | "float", saveOptions: FieldInit["saveOptions"], nullable = false): FieldInit => ({
      key: "value",
      dbConfig: { type, nullable },
      inputOptions: { label: "Value" },
      saveOptions,
    });

    it("limits numbers with min and max", () => {
      const price = field("float", { min: 0, max: 100 });
      expect(parsed(parse(price, "0"), "value")).toBe(0);
      expect(message(parse(price, "-1"))).toBe("Value must be at least 0");
      expect(message(parse(price, "100.5"))).toBe("Value must be at most 100");
      expect(message(parse(price, "abc"))).toBe("Enter a number");
    });

    it("checks text after trimming it, as the API does", () => {
      const code = field("varchar", { trim: true, minLength: 2, pattern: "^[A-Z]+$", patternMessage: "Use capitals" });
      expect(parsed(parse(code, "  AB "), "value")).toBe("AB");
      expect(message(parse(code, " A "))).toBe("Value must be at least 2 characters long");
      expect(message(parse(code, "ab"))).toBe("Use capitals");
      expect(message(parse(field("varchar", { format: "email" }), "ada"))).toBe(
        "Value must be an email address, such as ada@example.com",
      );
    });

    it("lets a nullable column stay empty", () => {
      expect(parsed(parse(field("varchar", { format: "email" }, true), ""), "value")).toBeNull();
      expect(parsed(parse(field("float", { min: 1 }, true), ""), "value")).toBeNull();
      expect(message(parse(field("varchar", { format: "email" }), ""))).toMatch(/^Value must be an email address/);
    });
  });

  describe("checkbox", () => {
    const field: FieldInit = { key: "active", dbConfig: { type: "boolean" } };

    it("passes booleans through", () => {
      expect(parsed(parse(field, true), "active")).toBe(true);
      expect(parsed(parse(field, false), "active")).toBe(false);
    });

    it("rejects anything else", () => {
      expect(parse(field, "true").success).toBe(false);
    });
  });

  describe("select", () => {
    const field: FieldInit = {
      key: "status",
      dbConfig: { type: "varchar" },
      inputOptions: { selectOptions: options },
    };

    it("accepts a listed option", () => {
      expect(parsed(parse(field, "two"), "status")).toBe("two");
    });

    it("rejects an unlisted option", () => {
      expect(message(parse(field, "three"))).toBe("Choose one of the listed options");
    });

    it("rejects empty when required, and makes it null when nullable", () => {
      expect(message(parse(field, ""))).toBe("Choose an option");
      expect(parsed(parse({ ...field, dbConfig: { type: "varchar", nullable: true } }, ""), "status")).toBeNull();
    });
  });

  describe("multi-select", () => {
    const field: FieldInit = {
      key: "tags",
      dbConfig: { type: "jsonb" },
      inputOptions: { type: "multi-select", selectOptions: options },
    };

    it("accepts listed options, and an empty list when not required", () => {
      expect(parsed(parse(field, ["one", "two"]), "tags")).toEqual(["one", "two"]);
      expect(parsed(parse(field, []), "tags")).toEqual([]);
    });

    it("rejects unlisted options", () => {
      expect(message(parse(field, ["one", "nope"]))).toBe("Choose from the listed options");
    });

    it("rejects an empty list when required", () => {
      const required = {
        ...field,
        inputOptions: { type: "multi-select", selectOptions: options, required: true },
      } as FieldInit;
      expect(message(parse(required, []))).toBe("Choose at least one option");
      expect(parse(required, ["one"]).success).toBe(true);
    });
  });

  describe("date", () => {
    const date: FieldInit = { key: "dueOn", dbConfig: { type: "date" }, inputOptions: { label: "Due" } };

    it("passes YYYY-MM-DD through unchanged", () => {
      expect(parsed(parse(date, "2024-02-29"), "dueOn")).toBe("2024-02-29");
    });

    it("rejects other formats", () => {
      expect(message(parse(date, "29/02/2024"))).toBe("Enter a date");
      expect(message(parse(date, "2024-2-9"))).toBe("Enter a date");
    });

    it("rejects empty when required, and makes it null when nullable", () => {
      expect(message(parse(date, ""))).toBe("Due is required");
      expect(parsed(parse({ ...date, dbConfig: { type: "date", nullable: true } }, ""), "dueOn")).toBeNull();
    });

    it("turns a datetime-local value into an ISO timestamp in the browser's time zone", () => {
      const stamp: FieldInit = { key: "seenAt", dbConfig: { type: "timestamptz" } };
      expect(parsed(parse(stamp, "2024-01-02T03:04"), "seenAt")).toBe(new Date(2024, 0, 2, 3, 4).toISOString());
      expect(message(parse(stamp, "2024-13-45T99:99"))).toBe("Enter a date and time");
    });

    it.each(["UTC", "Asia/Kathmandu", "America/New_York"])("sends a timestamp as it was entered, in %s", (zone) => {
      vi.stubEnv("TZ", zone);
      const stamp: FieldInit = { key: "startsAt", dbConfig: { type: "timestamp" } };
      expect(parsed(parse(stamp, "2024-01-02T03:04"), "startsAt")).toBe("2024-01-02T03:04");
      expect(parsed(parse(stamp, "2024-03-10T02:30"), "startsAt")).toBe("2024-03-10T02:30");
      expect(message(parse(stamp, "2024-13-45T99:99"))).toBe("Enter a date and time");
      expect(message(parse(stamp, ""))).toMatch(/is required$/);
    });
  });

  describe("json", () => {
    const field: FieldInit = { key: "meta", dbConfig: { type: "jsonb" }, inputOptions: { label: "Meta" } };

    it("parses objects, arrays and scalars", () => {
      expect(parsed(parse(field, '{"a":[1,2]}'), "meta")).toEqual({ a: [1, 2] });
      expect(parsed(parse(field, "[1]"), "meta")).toEqual([1]);
      expect(parsed(parse(field, "0"), "meta")).toBe(0);
      expect(parsed(parse(field, "null"), "meta")).toBeNull();
    });

    it("reports invalid JSON with the parser's message", () => {
      expect(message(parse(field, "{oops"))).toMatch(/^Enter valid JSON\. /);
    });

    it("rejects empty when required, and makes it null when nullable", () => {
      expect(message(parse(field, " "))).toBe("Meta is required");
      expect(parsed(parse({ ...field, dbConfig: { type: "jsonb", nullable: true } }, ""), "meta")).toBeNull();
    });
  });

  describe("uuid", () => {
    const field: FieldInit = { key: "ownerId", dbConfig: { type: "uuid" }, inputOptions: { label: "Owner" } };
    const id = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";

    it("accepts a UUID, in any case, and trims it", () => {
      expect(parsed(parse(field, `  ${id}  `), "ownerId")).toBe(id);
      expect(parsed(parse(field, id.toUpperCase()), "ownerId")).toBe(id.toUpperCase());
    });

    it("rejects other text", () => {
      expect(message(parse(field, "not-a-uuid"))).toMatch(/^Enter a UUID/);
      expect(message(parse(field, id.slice(0, -1)))).toMatch(/^Enter a UUID/);
    });

    it("rejects empty when required, and makes it null when nullable", () => {
      expect(message(parse(field, ""))).toBe("Owner is required");
      expect(parsed(parse({ ...field, dbConfig: { type: "uuid", nullable: true } }, ""), "ownerId")).toBeNull();
    });
  });
});
