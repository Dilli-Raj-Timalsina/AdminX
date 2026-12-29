import { describe, expect, it } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { CodeEntity, CounterEntity, EveryTypeEntity, PersonEntity, ProductEntity } from "@/__tests__/fixtures";
import { type FieldDefinition, findEntityProblems, resolveEntity } from "@/entities";
import { liveTable } from "@/migrate/__tests__/live";
import { compareTables } from "@/migrate/compare";
import type { LiveIndex } from "@/migrate/live-tables";
import { toDefinitions } from "../definitions";
import type { FoundTable } from "../read-tables";
import { foundTable, otherTable } from "./found";

const index = (columns: string[], more: Partial<LiveIndex> = {}): LiveIndex => ({
  name: columns.join("_"),
  columns,
  unique: false,
  primary: false,
  constraint: false,
  plain: true,
  ...more,
});
const key = (column: string, table: string, more = {}) => ({
  name: `${column}_fkey`,
  columns: [column],
  table,
  targets: ["id"],
  onDelete: "a",
  ...more,
});

/** The only table's definition and notes. It has to be one that AdminX accepts. */
const pullOne = (table: FoundTable) => {
  const { pulled, skipped } = toDefinitions([table]);
  expect(skipped).toEqual([]);
  const [{ definition, notes }] = pulled;
  expect(findEntityProblems([definition])).toEqual([]);
  return { definition, notes, field: (name: string) => definition.fields.find((field) => field.key === name) };
};
const fieldOf = (type: string, more = {}): FieldDefinition | undefined =>
  pullOne(otherTable("things", { it: { type, ...more } })).field("it");
const reasonOf = (table: FoundTable) => {
  const { pulled, skipped } = toDefinitions([table]);
  expect(pulled).toEqual([]);
  return skipped[0].reason;
};

describe("a definition for a table that AdminX made", () => {
  const entities = [EveryTypeEntity, CodeEntity, CounterEntity, ProductEntity, PersonEntity, ...exampleEntities];

  it("asks for the same table", () => {
    const live = entities.map((entity) => liveTable(entity, entities));
    const { pulled, skipped } = toDefinitions(live.map((table) => foundTable(table)));
    expect(skipped).toEqual([]);
    const definitions = pulled.map(({ definition }) => definition);
    expect(findEntityProblems(definitions)).toEqual([]);
    const differences = compareTables(definitions.map(resolveEntity), live).filter(({ changes }) => changes.length);
    expect(differences).toEqual([]);
    expect(pulled.flatMap(({ notes }) => notes)).toEqual([]);
  });

  it("leaves out what AdminX fills in", () => {
    const notes = resolveEntity({
      key: "notes",
      dbConfig: { timestamps: true },
      fields: [
        { key: "title", dbConfig: { type: "varchar" } },
        { key: "body", dbConfig: { type: "text", nullable: true } },
      ],
    });
    expect(pullOne(foundTable(liveTable(notes))).definition).toEqual({
      key: "notes",
      dbConfig: { timestamps: true },
      fields: [
        { key: "title", dbConfig: { type: "varchar" } },
        { key: "body", dbConfig: { type: "text", nullable: true } },
      ],
    });
  });
});

describe("types", () => {
  it.each([
    ["character varying(255)", { type: "varchar" }, undefined],
    ["character varying(40)", { type: "varchar" }, 40],
    ["character varying(300)", { type: "text" }, 300],
    ["character varying", { type: "text" }, undefined],
    ["character(1)", { type: "char" }, undefined],
    ["character(3)", { type: "varchar" }, 3],
    ["extensions.citext", { type: "text" }, undefined],
    ["bigint", { type: "float" }, undefined],
    ["numeric(10,2)", { type: "float" }, undefined],
    ["real", { type: "float" }, undefined],
    ["smallint", { type: "smallint" }, undefined],
    ["timestamp(3) without time zone", { type: "timestamp" }, undefined],
    ["timestamp(6) with time zone", { type: "timestamptz" }, undefined],
    ["json", { type: "jsonb" }, undefined],
  ])("%s", (type, dbConfig, maxLength) => {
    expect(fieldOf(type, { required: true })).toEqual({
      key: "it",
      dbConfig,
      ...(maxLength && { saveOptions: { maxLength } }),
    });
  });

  it("makes a select of an enum, and reads a domain as the type it's based on", () => {
    expect(fieldOf("mood", { options: ["very_happy", "SAD", "50/50", ""] })).toEqual({
      key: "it",
      dbConfig: { type: "varchar", nullable: true },
      inputOptions: {
        selectOptions: [
          { label: "Very happy", value: "very_happy" },
          { label: "Sad", value: "SAD" },
          { label: "50/50", value: "50/50" },
        ],
      },
    });
    expect(fieldOf("email", { baseType: "character varying(120)" })?.saveOptions).toEqual({ maxLength: 120 });
  });

  it("leaves out columns that AdminX can't show or fill in, and says so", () => {
    const { definition, notes } = pullOne(
      otherTable("things", {
        name: { type: "text", required: true },
        tags: { type: "text[]" },
        total: { type: "integer", generated: true, required: true, filled: true },
        "two words": { type: "text" },
        photo: { type: "bytea", required: true },
      }),
    );
    expect(definition.fields.map((field) => field.key)).toEqual(["id", "name"]);
    expect(notes).toEqual([
      "Left out tags: AdminX has no type like text[].",
      "Left out total: Postgres works it out by itself.",
      expect.stringMatching(/^Left out "two words": a column's name may use only letters/),
      "Left out photo: AdminX has no type like bytea.",
      "AdminX can change its rows but not add any, because a new one needs a value for photo.",
    ]);
  });
});

describe("secrets", () => {
  it("stay in the database, by the names that people give them", () => {
    const secrets = [
      "password",
      "password_hash",
      "encryptedPassword",
      "resetToken",
      "api_key",
      "stripeSecretKey",
      "salt",
    ];
    const others = { secretary: "text", token_count: "integer", password_changed_at: "date", keyboard: "text" };
    const columns = [...secrets.map((name) => [name, "text"]), ...Object.entries(others)];
    const { definition, notes } = pullOne(
      otherTable("users", Object.fromEntries(columns.map(([name, type]) => [name, { type }]))),
    );
    expect(definition.fields.map((field) => field.key)).toEqual(["id", ...Object.keys(others)]);
    expect(notes).toHaveLength(secrets.length);
    expect(notes[0]).toBe("Left out password: it looks like a secret. Add it to the fields if it isn't one.");
  });
});

describe("defaults", () => {
  it("are kept when they're one value that the definition can have", () => {
    const text = { type: "character varying(255)" };
    const { field } = pullOne(
      otherTable(
        "orders",
        {
          status: { ...text, filled: true, default: "'new'::character varying" },
          code: { ...text, filled: true, default: "'x'::character varying" },
          token_count: { type: "integer", filled: true, default: "0" },
          batch: { type: "uuid", filled: true, default: "gen_random_uuid()" },
        },
        { indexes: [index(["code"], { unique: true })] },
      ),
    );
    expect(field("status")?.dbConfig.default).toBe("new");
    expect(field("token_count")?.dbConfig.default).toBe(0);
    expect(field("code")?.dbConfig).toMatchObject({ unique: true });
    expect(field("code")?.dbConfig).not.toHaveProperty("default");
    expect(field("batch")?.dbConfig).not.toHaveProperty("default");
  });
});

describe("the current time", () => {
  const typed = { type: "timestamp with time zone", filled: true };

  it("is what the database fills in, wherever that's the default", () => {
    const times = {
      placed_at: "CURRENT_TIMESTAMP",
      inserted_at: "timezone('utc'::text, now())",
      lastModified: "(now())::timestamp without time zone",
      updated_on: "('now'::text)::date",
      expires_at: "(now() + '7 days'::interval)",
    };
    const { definition } = pullOne(
      otherTable(
        "events",
        Object.fromEntries(Object.entries(times).map(([name, value]) => [name, { ...typed, default: value }])),
      ),
    );
    const kinds = definition.fields.slice(1).map(({ key, dbConfig }) => [key, dbConfig.autoTimestamp]);
    expect(Object.fromEntries(kinds)).toEqual({
      placed_at: "create",
      inserted_at: "create",
      lastModified: "update",
      updated_on: undefined,
      expires_at: undefined,
    });
  });

  it("may be missing from old rows, which a migration then leaves alone", () => {
    const table = otherTable("events", { created_at: { ...typed, stamped: true, default: "now()" } });
    const { definition, field } = pullOne(table);
    expect(field("created_at")?.dbConfig).toEqual({ type: "timestamptz", nullable: true, autoTimestamp: "create" });
    expect(compareTables([resolveEntity(definition)], [table])[0].changes).toEqual([]);
  });
});

describe("ids", () => {
  const primary = (...columns: string[]) => ({ indexes: [index(columns, { unique: true, primary: true })] });

  it("can have another name, and be the person's to choose", () => {
    const { definition } = pullOne(
      otherTable("orders", { orderNo: { type: "integer", required: true }, id: { type: "text" } }, primary("orderNo")),
    );
    expect(definition.fields).toEqual([
      { key: "other_id", dbConfig: { columnName: "id", type: "text", nullable: true } },
      {
        key: "id",
        dbConfig: { columnName: "orderNo", type: "integer" },
        inputOptions: { label: "Order no", readOnly: false },
      },
    ]);
  });

  it("are needed, one for each row", () => {
    expect(reasonOf({ ...otherTable("log", {}), indexes: [] })).toBe(
      "it has no primary key, and AdminX finds a row by that",
    );
    const link = otherTable("links", { a: { type: "integer" }, b: { type: "integer" } }, primary("a", "b"));
    expect(reasonOf(link)).toBe("its primary key is a and b together, and AdminX needs one of a single column");
    expect(reasonOf(otherTable("t", { n: { type: "numeric" } }, primary("n")))).toContain(
      "n, is numeric. It can be a uuid",
    );
    expect(reasonOf(otherTable("sessions", { token: { type: "text" } }, primary("token")))).toContain(
      "looks like a secret",
    );
    expect(reasonOf(otherTable("odd name", {}))).toContain("letters, digits and underscores");
    expect(reasonOf(otherTable("hidden", {}, { readable: false }))).toContain("may not read it");
  });
});

describe("foreign keys", () => {
  const users = otherTable("users", { name: { type: "text" } });
  const posts = (type: string, foreignKey: object, more = {}, indexes: LiveIndex[] = []) =>
    otherTable(
      "posts",
      { user_id: { type, ...more } },
      { foreignKeys: [key("user_id", "users", foreignKey)], indexes },
    );
  const pullPosts = (table: FoundTable, others = [users]) => {
    const { pulled } = toDefinitions([table, ...others]);
    expect(findEntityProblems(pulled.map(({ definition }) => definition))).toEqual([]);
    const { definition, notes } = pulled[0];
    return { dbConfig: definition.fields[1].dbConfig, notes };
  };

  it("become references, with what happens on delete and without an index that isn't there", () => {
    expect(pullPosts(posts("bigint", { onDelete: "c" }, { required: true }, [index(["user_id"])])).dbConfig).toEqual({
      type: "integer",
      references: "users",
      onDelete: "cascade",
    });
    expect(pullPosts(posts("integer", { onDelete: "n" })).dbConfig).toEqual({
      type: "integer",
      nullable: true,
      references: "users",
      onDelete: "set-null",
      indexed: false,
    });
    const unique = pullPosts(posts("integer", {}, {}, [index(["user_id"], { unique: true })]));
    expect(unique.dbConfig).toEqual({ type: "integer", nullable: true, references: "users", unique: true });
  });

  it("stay plain fields when AdminX can't follow them, and say why", () => {
    const cases: Array<[FoundTable, FoundTable[], string]> = [
      [posts("integer", {}), [], "which has no entity"],
      [posts("integer", { targets: ["name"] }), [users], "but to its name and not to its id"],
      [posts("integer", { onDelete: "d" }), [users], "with a default for when that row is deleted"],
      [posts("integer", { onDelete: "n" }, { required: true }), [users], "although it can't be empty"],
      [posts("smallint", {}), [users], "whose id has another type than smallint"],
    ];
    for (const [table, others, why] of cases) {
      const { dbConfig, notes } = pullPosts(table, others);
      expect(dbConfig.references).toBeUndefined();
      expect(notes).toEqual([expect.stringMatching(/^user_id refers to users, .* It's a plain field\.$/)]);
      expect(notes[0]).toContain(why);
    }
  });

  it("can be to an entity that the project has already, under its own key", () => {
    const target = { key: "people", table: "users", idColumn: "id", idType: "integer" as const };
    const { pulled } = toDefinitions([posts("integer", {}), otherTable("people", {})], [target]);
    expect(pulled[0].definition.fields[1].dbConfig.references).toBe("people");
    expect(pulled[1].definition).toMatchObject({ key: "people_table", dbConfig: { tableName: "people" } });
  });
});

describe("indexes and comments", () => {
  it("are in the definition when AdminX could have made them", () => {
    const { definition } = pullOne(
      otherTable(
        "stock",
        { sku: { type: "text", comment: " As on the label " }, place: { type: "text" }, tags: { type: "text[]" } },
        {
          comment: "What's where",
          indexes: [
            index(["sku"], { unique: true }),
            index(["place"]),
            index(["place", "sku"], { unique: true }),
            index(["place", "sku"], { unique: true, name: "again" }),
            index(["place", "tags"]),
            index(["sku", "id"], { plain: false }),
          ],
        },
      ),
    );
    expect(definition).toEqual({
      key: "stock",
      dbConfig: { indexes: [{ fields: ["place", "sku"], unique: true }] },
      display: { description: "What's where" },
      fields: [
        { key: "id", dbConfig: { type: "integer" } },
        {
          key: "sku",
          dbConfig: { type: "text", nullable: true, unique: true },
          inputOptions: { helpText: "As on the label" },
        },
        { key: "place", dbConfig: { type: "text", nullable: true, indexed: true } },
      ],
    });
  });

  it("keep the names of tables and columns that aren't in snake_case", () => {
    const { definition } = pullOne(otherTable("OrderLines", { unitPrice: { type: "numeric", required: true } }));
    expect(definition).toMatchObject({ key: "OrderLines", dbConfig: { tableName: "OrderLines" } });
    expect(definition.fields[1]).toEqual({ key: "unitPrice", dbConfig: { columnName: "unitPrice", type: "float" } });
  });
});
