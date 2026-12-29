import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { exampleEntities } from "../../__tests__/example-entities";
import { EveryTypeEntity, ProductEntity } from "../../__tests__/fixtures";
import { EntityDefinitionError, findEntityProblems, findEntityWarnings } from "../check";
import { defineEntity } from "../define";
import { COLUMN_INPUT_TYPES, resolveEntity } from "../resolve";
import { EXAMPLE_DEFINITION } from "../schema";
import type { EntityDefinition, IDbColumnType } from "../types";
import { arbitraryDefinition } from "./arbitrary-definition";

/** The problems as people read them: where, then what. */
const problems = (...definitions: unknown[]) =>
  findEntityProblems(definitions).map(({ where, message }) => `${where}: ${message}`);

/** The problems of an entity with these fields, without the entity's name. */
const fieldProblems = (...fields: unknown[]) =>
  problems({ key: "things", fields }).map((problem) => problem.replace('Entity "things", ', ""));

const varchar = { type: "varchar" };
const options = [
  { label: "To do", value: "todo" },
  { label: "Done", value: "done" },
];

describe("findEntityProblems accepts", () => {
  it("the example entities, as they're written, filled in, and as JSON", () => {
    const definitions = [...exampleEntities, ProductEntity, EveryTypeEntity, EXAMPLE_DEFINITION];
    expect(problems(...definitions)).toEqual([]);
    const resolved = definitions.map((definition) => resolveEntity(definition as EntityDefinition));
    expect(problems(...resolved)).toEqual([]);
    expect(problems(...JSON.parse(JSON.stringify(resolved)))).toEqual([]);
  });

  it("every input that suits a column", () => {
    for (const [type, inputs] of Object.entries(COLUMN_INPUT_TYPES)) {
      for (const input of inputs) {
        const needsOptions = input === "select" || input === "multi-select";
        const selectOptions = needsOptions ? [{ label: "A", value: "a" }] : undefined;
        const field = { key: "value", dbConfig: { type }, inputOptions: { type: input, selectOptions } };
        expect(fieldProblems(field), `${type} with ${input}`).toEqual([]);
      }
    }
  });

  it("inputs that send what the column takes, and any input that can't be changed", () => {
    expect(fieldProblems({ key: "ref", dbConfig: { type: "uuid" }, inputOptions: { type: "text" } })).toEqual([]);
    expect(fieldProblems({ key: "id", dbConfig: { type: "integer" }, inputOptions: { type: "text" } })).toEqual([]);
    const hidden = { key: "n", dbConfig: { type: "integer" }, inputOptions: { type: "text", hidden: true } };
    expect(fieldProblems(hidden)).toEqual([]);
  });

  it("a primary key and timestamps that the entity defines itself", () => {
    expect(
      problems({
        key: "events",
        fields: [
          { key: "id", dbConfig: { type: "varchar", columnName: "code" } },
          { key: "createdAt", dbConfig: { type: "timestamptz", autoTimestamp: "create" } },
        ],
        dbConfig: { timestamps: true, indexes: [{ fields: ["createdAt", "code"] }, { fields: ["updated_at"] }] },
      }),
    ).toEqual([]);
  });
});

describe("findEntityProblems on the shape of a definition", () => {
  it("says what's missing, with what goes there", () => {
    expect(problems({})).toEqual([
      expect.stringMatching(/^entities\[0\], key: missing\. The entity's name, in the plural, such as "tasks"/),
      expect.stringMatching(/^entities\[0\], fields: missing\. The columns of the table, such as \[\{ "key": "title"/),
    ]);
    expect(fieldProblems({ key: "title" })).toEqual([
      'field "title", dbConfig: missing. How the field is stored, such as { "type": "varchar" }.',
    ]);
    expect(fieldProblems({ key: "title", dbConfig: {} })).toEqual([
      expect.stringMatching(/^field "title", dbConfig.type: missing\. The column's type: varchar for short text/),
    ]);
  });

  it("finds the property that a misspelled one is meant to be", () => {
    expect(fieldProblems({ key: "sku", dbConfig: { type: "varchar", uniqe: true } })).toEqual([
      'field "sku", dbConfig.uniqe: unknown property. Did you mean "unique"?',
    ]);
    expect(fieldProblems({ key: "sku", dbConfig: varchar, inputOptions: { read_only: true } })).toEqual([
      'field "sku", inputOptions.read_only: unknown property. Did you mean "readOnly"?',
    ]);
    expect(fieldProblems({ key: "sku", dbConfig: { ...varchar, collation: "C" } })).toEqual([
      'field "sku", dbConfig.collation: unknown property. The properties here are type, columnName, nullable, default, unique, indexed, references, onDelete, autoTimestamp.',
    ]);
  });

  it("sends a property in the wrong place to the right one, and checks its value for that place", () => {
    expect(problems({ name: "tasks", timestamps: true, table: "todo", fields: [] })).toEqual([
      'Entity "tasks", name: unknown property. Did you mean "key"?',
      'Entity "tasks", timestamps: unknown property. Use dbConfig.timestamps instead.',
      'Entity "tasks", table: unknown property. Use dbConfig.tableName instead.',
    ]);
    // A flat field, as many other tools have it: one problem for each mistake, and none for the missing dbConfig.
    expect(fieldProblems({ name: "title", type: "string", required: true, unique: "yes" })).toEqual([
      'field "title", name: unknown property. Did you mean "key"?',
      'field "title", type: unknown property. Use dbConfig.type instead.',
      'field "title", required: unknown property. Use inputOptions.required instead.',
      'field "title", unique: unknown property. Use dbConfig.unique instead.',
      'field "title", type: "string" isn\'t a column type. Did you mean varchar?',
      'field "title", unique: must be true or false, not the text "yes"',
    ]);
    expect(fieldProblems({ key: "price", dbConfig: { type: "float" }, validation: { minimum: "0" } })).toEqual([
      'field "price", validation: unknown property. Did you mean "saveOptions"?',
      'field "price", validation.minimum: unknown property. Did you mean "min"?',
      'field "price", validation.minimum: must be a number, not the text "0"',
    ]);
    // It can't go in a dbConfig that isn't an object.
    expect(fieldProblems({ key: "title", dbConfig: "varchar", type: "varchar" })).toEqual([
      'field "title", type: unknown property. Use dbConfig.type instead.',
      expect.stringMatching(/^field "title", dbConfig: must be an object, not the text "varchar"\./),
    ]);
  });

  it("finds the mistakes behind a wrong name at the same time, and says where they're written", () => {
    const definition = {
      key: "orders",
      timestamps: true,
      dbConfig: { indexes: [{ columns: ["createdAt", "stauts"] }] },
      columns: [
        { name: "total", type: "float", saveOptions: { max: 1, min: 2 } },
        { key: "status", dbConfig: varchar, inputOptions: { options: [{ text: "New", id: "new" }, "paid"] } },
      ],
    };
    expect(findEntityProblems([definition]).map(({ path, message }) => [path.join("."), message])).toEqual([
      ["dbConfig.indexes.0.columns", 'unknown property. Did you mean "fields"?'],
      ["timestamps", "unknown property. Use dbConfig.timestamps instead."],
      ["columns", 'unknown property. Did you mean "fields"?'],
      // createdAt is fine: dbConfig.timestamps adds it, wherever timestamps is written.
      ["dbConfig.indexes.0.columns.1", 'there\'s no field "stauts". Did you mean "status"?'],
      ["columns.0.name", 'unknown property. Did you mean "key"?'],
      ["columns.0.type", "unknown property. Use dbConfig.type instead."],
      ["columns.0.saveOptions.min", "2 is more than max, which is 1"],
      ["columns.1.inputOptions.options", 'unknown property. Did you mean "selectOptions"?'],
      ["columns.1.inputOptions.options.0.text", 'unknown property. Did you mean "label"?'],
      ["columns.1.inputOptions.options.0.id", 'unknown property. Did you mean "value"?'],
      [
        "columns.1.inputOptions.options.1",
        expect.stringMatching(/^must be an object, not the text "paid"\. A choice,/),
      ],
    ]);
  });

  it("explains what this format doesn't have", () => {
    const field = { key: "id", dbConfig: { type: "uuid", primaryKey: true } };
    expect(fieldProblems(field)).toEqual([
      'field "id", dbConfig.primaryKey: unknown property. The primary key is the field with the key "id". AdminX adds a uuid one when no field has it.',
    ]);
    const entity = { key: "posts", fields: [], hasMany: ["comments"], manyToMany: { tags: "post_tags" } };
    expect(problems(entity)).toEqual([
      'Entity "posts", hasMany: unknown property. The other entity has a field that references this one, and that\'s all it takes, so leave it out.',
      'Entity "posts", manyToMany: unknown property. For any number of records on both sides, add an entity for the links between them, with a field that references each side.',
    ]);
  });

  it("knows what other tools call a reference, and a record's name", () => {
    for (const name of ["foreignKey", "ref", "relation", "belongsTo"]) {
      expect(fieldProblems({ key: "parentId", dbConfig: { type: "uuid", [name]: "things" } }), name).toEqual([
        `field "parentId", dbConfig.${name}: unknown property. Did you mean "references"?`,
      ]);
    }
    expect(fieldProblems({ key: "parentId", dbConfig: { type: "uuid" }, references: { entity: "things" } })).toEqual([
      'field "parentId", references: unknown property. Use dbConfig.references instead.',
      expect.stringMatching(
        /^field "parentId", references: must be text, not an object\. The key of another entity, or /,
      ),
    ]);
    const title = { key: "tasks", fields: [{ key: "name", dbConfig: varchar }], display: { titleField: ["name"] } };
    expect(problems(title)).toEqual([
      'Entity "tasks", display.titleField: unknown property. Did you mean "titleFields"?',
    ]);
  });

  it.each([
    ["string", "varchar"],
    ["VARCHAR(100)", "varchar? Limit its length with saveOptions.maxLength"],
    ["Text", "text"],
    ["int", "integer"],
    ["number", "integer or float"],
    ["decimal(10, 2)", "float"],
    ["bool", "boolean"],
    ["datetime", "timestamptz"],
    ["timestamp with time zone", "timestamptz"],
    ["timestamp(6) with time zone", "timestamptz"],
    ["json", "jsonb"],
    ["guid", "uuid"],
    ["enum", "varchar with inputOptions.selectOptions"],
    ["email", "varchar with saveOptions.format"],
    ["bolean", "boolean"],
  ])("knows the column type that %s is meant to be", (type, meant) => {
    const [problem, ...others] = fieldProblems({ key: "value", dbConfig: { type } });
    expect(problem).toContain(`"${type}" isn't a column type. Did you mean ${meant}`);
    expect(others).toEqual([]);
  });

  it("lists the types when it can't tell which one is meant", () => {
    expect(fieldProblems({ key: "value", dbConfig: { type: "geography" } })).toEqual([
      'field "value", dbConfig.type: "geography" isn\'t a column type. The types are boolean, char, varchar, text, smallint, integer, float, date, timestamp, timestamptz, jsonb, uuid.',
    ]);
    expect(fieldProblems({ key: "value", dbConfig: varchar, inputOptions: { type: "dropdown" } })).toEqual([
      'field "value", inputOptions.type: "dropdown" isn\'t an input type. Did you mean select?',
    ]);
  });

  it("refuses values of the wrong type", () => {
    expect(problems({ key: "things", fields: { title: varchar } })).toEqual([
      expect.stringMatching(/^Entity "things", fields: must be a list, not an object\. The columns of the table/),
    ]);
    const field = {
      key: 5,
      dbConfig: { type: "varchar", nullable: "yes", autoTimestamp: "always" },
      inputOptions: { label: "", selectOptions: ["todo", { label: "Done", value: 1 }] },
      saveOptions: { minLength: -1, maxLength: 2.5, format: "phone", validate: "value > 0" },
    };
    expect(fieldProblems(field)).toEqual([
      "fields[0], key: must be text, not 5",
      'fields[0], dbConfig.nullable: must be true or false, not the text "yes"',
      'fields[0], dbConfig.autoTimestamp: must be "create" or "update", not the text "always"',
      "fields[0], inputOptions.label: can't be empty",
      'fields[0], inputOptions.selectOptions[0]: must be an object, not the text "todo". A choice, such as { "label": "To do", "value": "todo" }.',
      "fields[0], inputOptions.selectOptions[1].value: must be text, not 1",
      "fields[0], saveOptions.minLength: must be 0 or more, not -1",
      "fields[0], saveOptions.maxLength: must be a whole number, not 2.5",
      'fields[0], saveOptions.format: must be "email" or "url", not the text "phone"',
      'fields[0], saveOptions.validate: must be a function, not the text "value > 0". JSON can\'t hold functions: use the rules min, max, minLength, maxLength, pattern and format, or define the entity in TypeScript.',
    ]);
  });

  it("refuses anything that isn't a definition, such as a name its file doesn't export", () => {
    expect(problems(undefined, null, "tasks", [])).toEqual([
      "entities[0]: is undefined. If it's imported, check the name that its file exports.",
      "entities[1]: is null. If it's imported, check the name that its file exports.",
      'entities[2]: must be an object, not the text "tasks"',
      "entities[3]: must be an object, not a list",
    ]);
  });
});

describe("findEntityProblems on names", () => {
  it("refuses names that aren't plain identifiers", () => {
    const rule = "may use only letters, digits and underscores, and must start with a letter or _";
    expect(problems({ key: "blog posts", dbConfig: { tableName: "posts;" }, fields: [] })).toEqual([
      `Entity "blog posts", key: "blog posts" ${rule}`,
      `Entity "blog posts", dbConfig.tableName: "posts;" ${rule}`,
    ]);
    expect(fieldProblems({ key: "1st", dbConfig: { ...varchar, columnName: 'a"b' } })).toEqual([
      `field "1st", key: "1st" ${rule}`,
      `field "1st", dbConfig.columnName: "a\\"b" ${rule}`,
    ]);
    expect(fieldProblems({ key: "", dbConfig: varchar })).toEqual(["fields[0], key: can't be empty"]);
    for (const key of ["books", "blog_posts", "_draft", "isbn13", "blogPosts", "a".repeat(63)]) {
      expect(problems({ key, fields: [{ key, dbConfig: varchar }] }), key).toEqual([]);
    }
  });

  it("refuses names that are too long for Postgres, also once they're in snake_case", () => {
    expect(problems({ key: "a".repeat(64), fields: [] })).toEqual([
      expect.stringMatching(/, key: "a+" is 64 characters long, and may have at most 63$/),
    ]);
    const key = `aB${"c".repeat(61)}`;
    expect(problems({ key, fields: [{ key, dbConfig: varchar }] })).toEqual([
      expect.stringMatching(/key: the table name "a_bc+" is 64 characters long.*Set a shorter one in dbConfig.tableN/),
      expect.stringMatching(/key: the column name "a_bc+" is 64 characters long.*Set a shorter one in dbConfig.colu/),
    ]);
  });

  it("refuses two entities with the same key or table", () => {
    const tasks = { key: "tasks", fields: [] };
    expect(problems(tasks, tasks, { key: "Tasks", fields: [] })).toEqual([
      'Entity "tasks", key: entities[0] has this key too',
      'Entity "Tasks", key: Entity "tasks" uses the table "tasks" too',
    ]);
    expect(problems(tasks, { ...tasks, key: "todo", dbConfig: { tableName: "tasks" } })).toEqual([
      'Entity "todo", dbConfig.tableName: Entity "tasks" uses the table "tasks" too',
    ]);
  });

  it("refuses two fields with the same key or column, one that AdminX adds included", () => {
    const fields = [
      { key: "title", dbConfig: varchar },
      { key: "title", dbConfig: varchar },
      { key: "Title", dbConfig: varchar },
      { key: "name", dbConfig: { ...varchar, columnName: "title" } },
      { key: "ID", dbConfig: { type: "uuid" } },
      { key: "updatedAt", dbConfig: { type: "timestamptz" } },
    ];
    expect(problems({ key: "things", dbConfig: { timestamps: true }, fields })).toEqual([
      'Entity "things", field "title", key: fields[0] has this key too',
      'Entity "things", field "Title", key: field "title" uses the column "title" too. Give each field a column of its own.',
      'Entity "things", field "name", dbConfig.columnName: field "title" uses this column too. Give each field a column of its own.',
      'Entity "things", field "ID", key: AdminX adds the column "id" as the primary key. To define it yourself, give the field the key "id".',
      'Entity "things", field "updatedAt", key: dbConfig.timestamps adds the column "updated_at" too. Remove this field, or turn dbConfig.timestamps off.',
    ]);
  });

  it("refuses an index on a field the entity doesn't have", () => {
    const dbConfig = { indexes: [{ fields: ["title", "autor"] }, { fields: [] }] };
    const fields = [
      { key: "title", dbConfig: varchar },
      // A field with a mistake still counts as a field.
      { key: "isbn", dbConfig: { type: "string" } },
    ];
    expect(problems({ key: "books", dbConfig, fields }).slice(0, 2)).toEqual([
      'Entity "books", dbConfig.indexes[1].fields: can\'t be empty',
      'Entity "books", dbConfig.indexes[0].fields[1]: there\'s no field "autor"',
    ]);
    const index = (name: string) => problems({ key: "books", dbConfig: { indexes: [{ fields: [name] }] }, fields });
    expect(index("isbn")).toHaveLength(1);
    expect(index("titel")[0]).toContain('there\'s no field "titel". Did you mean "title"?');
  });
});

describe("findEntityProblems on a field's settings", () => {
  it("refuses a primary key that a URL can't hold", () => {
    expect(fieldProblems({ key: "id", dbConfig: { type: "jsonb" } })).toEqual([
      'field "id", dbConfig.type: the id is the primary key, and can be uuid, integer, smallint, varchar, text or char, not jsonb',
    ]);
  });

  it("refuses an input that sends what the column doesn't take", () => {
    const input = (type: IDbColumnType, inputType: string, selectOptions?: unknown) =>
      fieldProblems({ key: "value", dbConfig: { type }, inputOptions: { type: inputType, selectOptions } });
    expect(input("integer", "text")).toEqual([
      'field "value", inputOptions.type: a text input sends text, and an integer column takes a number. Use number.',
    ]);
    expect(input("boolean", "select", options)).toEqual([
      'field "value", inputOptions.type: a select input sends text, and a boolean column takes true or false. Use checkbox.',
    ]);
    expect(input("varchar", "multi-select", options)).toEqual([
      'field "value", inputOptions.type: a multi-select input sends a list, and a varchar column takes text. Use text or select, or make the column jsonb.',
    ]);
  });

  it("refuses a select without options, and options that do nothing", () => {
    const withOptions = (type: IDbColumnType, inputOptions: object) =>
      fieldProblems({ key: "value", dbConfig: { type }, inputOptions });
    expect(withOptions("varchar", { type: "select" })).toEqual([
      'field "value", inputOptions.selectOptions: a select needs options, such as [{ "label": "To do", "value": "todo" }]',
    ]);
    expect(withOptions("varchar", { type: "text", selectOptions: options })).toEqual([
      'field "value", inputOptions.selectOptions: do nothing in a text input. Remove them, or leave out inputOptions.type.',
    ]);
    expect(withOptions("integer", { selectOptions: options })).toEqual([
      'field "value", inputOptions.selectOptions: do nothing in an integer column. Store one of the options in a varchar column, or any number of them in a jsonb column.',
    ]);
  });

  it("refuses options that can't be told apart or stored", () => {
    const selectOptions = [...options, { label: "Finished", value: "done" }];
    expect(fieldProblems({ key: "status", dbConfig: varchar, inputOptions: { selectOptions } })).toEqual([
      'field "status", inputOptions.selectOptions[2].value: selectOptions[1] has the value "done" too',
    ]);
    expect(
      fieldProblems({ key: "size", dbConfig: { type: "char" }, inputOptions: { selectOptions: options } }),
    ).toEqual([
      'field "size", inputOptions.selectOptions[0].value: "todo" doesn\'t fit in a char column. Use varchar or text.',
      'field "size", inputOptions.selectOptions[1].value: "done" doesn\'t fit in a char column. Use varchar or text.',
    ]);
  });

  it("refuses rules that can't apply to the column", () => {
    const rules = (type: IDbColumnType, saveOptions: object) =>
      fieldProblems({ key: "value", dbConfig: { type }, saveOptions }).map((text) =>
        text.replace('field "value", ', ""),
      );
    expect(rules("varchar", { min: 3 })).toEqual([
      "saveOptions.min: works on number columns, and this is a varchar column. To limit the length of text, use minLength.",
    ]);
    expect(rules("integer", { maxLength: 3, format: "email" })).toEqual([
      "saveOptions.maxLength: works on text columns, and this is an integer column. To limit a number, use max.",
      "saveOptions.format: works on text columns, and this is an integer column",
    ]);
    expect(rules("date", { min: 3 })).toEqual(["saveOptions.min: works on number columns, and this is a date column"]);
  });

  it("refuses rules that no value, or no text, could follow", () => {
    const rules = (type: IDbColumnType, saveOptions: object) =>
      fieldProblems({ key: "value", dbConfig: { type }, saveOptions }).map((text) =>
        text.replace('field "value", ', ""),
      );
    expect(rules("float", { min: 5, max: 1 })).toEqual(["saveOptions.min: 5 is more than max, which is 1"]);
    expect(rules("text", { minLength: 9, maxLength: 3 })).toEqual([
      "saveOptions.minLength: 9 is more than maxLength, which is 3",
    ]);
    expect(rules("smallint", { max: 40_000 })).toEqual([
      "saveOptions.max: 40000 doesn't fit in a smallint column, which holds -32768 to 32767",
    ]);
    expect(rules("varchar", { maxLength: 500 })).toEqual([
      "saveOptions.maxLength: a varchar column holds at most 255 characters. Use a text column for longer text.",
    ]);
    expect(rules("varchar", { pattern: "[a-z" })).toEqual([
      expect.stringMatching(/^saveOptions\.pattern: Invalid regular expression: /),
    ]);
    expect(rules("varchar", { patternMessage: "Use a code" })).toEqual([
      "saveOptions.patternMessage: does nothing without a pattern",
    ]);
  });
});

describe("findEntityProblems on references", () => {
  const users = { key: "users", fields: [{ key: "name", dbConfig: varchar }] };
  const counters = { key: "counters", fields: [{ key: "id", dbConfig: { type: "integer" } }] };
  const people = { key: "people", dbConfig: { tableName: "persons" }, fields: [] };
  /** The problems of a field of posts, among these other entities. */
  const reference = (dbConfig: object, more: object = {}) =>
    problems({ key: "posts", fields: [{ key: "authorId", dbConfig, ...more }] }, users, counters, people).map((text) =>
      text.replace('Entity "posts", field "authorId", ', ""),
    );

  it("accepts one to another entity, or to its own, with the type of that one's id", () => {
    expect(reference({ type: "uuid", references: "users" })).toEqual([]);
    expect(reference({ type: "uuid", references: "posts", nullable: true, onDelete: "set-null" })).toEqual([]);
    expect(reference({ type: "integer", references: "counters", unique: true, onDelete: "cascade" })).toEqual([]);
    // With any input that sends the id, and the list of records whatever type the id has.
    expect(reference({ type: "integer", references: "counters" }, { inputOptions: { type: "select" } })).toEqual([]);
    expect(reference({ type: "integer", references: "counters" }, { inputOptions: { type: "number" } })).toEqual([]);
    expect(reference({ type: "uuid", references: "users" }, { inputOptions: { type: "text" } })).toEqual([]);
  });

  it("refuses an entity that isn't there, and finds the one that's meant", () => {
    expect(reference({ type: "uuid", references: "user" })).toEqual([
      'dbConfig.references: there\'s no entity "user". Did you mean "users"?',
    ]);
    // The name of its table, which other tools ask for.
    expect(reference({ type: "uuid", references: "persons" })).toEqual([
      'dbConfig.references: there\'s no entity "persons". Did you mean "people"?',
    ]);
    expect(reference({ type: "uuid", references: "categories" })).toEqual([
      'dbConfig.references: there\'s no entity "categories". The entities are posts, users, counters, people.',
    ]);
  });

  it("doesn't look for entities that may be somewhere else", () => {
    const posts = { key: "posts", fields: [{ key: "authorId", dbConfig: { type: "uuid", references: "users" } }] };
    expect(findEntityProblems([posts])).toHaveLength(1);
    expect(findEntityProblems([posts], undefined, { partial: true })).toEqual([]);
    // What it can see still has to be right.
    expect(findEntityProblems([posts, { ...counters, key: "users" }], undefined, { partial: true })).toHaveLength(1);
  });

  it("refuses a type that the other entity's id doesn't have", () => {
    expect(reference({ type: "varchar", references: "users" })).toEqual([
      'dbConfig.type: holds the id of a record of "users", which is a uuid, not a varchar. Use uuid.',
    ]);
    expect(reference({ type: "uuid", references: "counters" })).toEqual([
      'dbConfig.type: holds the id of a record of "counters", which is an integer, not a uuid. Use integer.',
    ]);
    // Not an id at all: one problem, about the type.
    expect(reference({ type: "jsonb", references: "users" })).toEqual([
      "dbConfig.type: a field with references holds the id of a record, which can be uuid, integer, smallint, varchar, text or char, not jsonb",
    ]);
    // When the other id has a mistake, that's the one to report.
    const broken = { key: "teams", fields: [{ key: "id", dbConfig: { type: "string" } }] };
    const member = { key: "members", fields: [{ key: "teamId", dbConfig: { type: "uuid", references: "teams" } }] };
    expect(problems(member, broken)).toEqual([
      'Entity "teams", field "id", dbConfig.type: "string" isn\'t a column type. Did you mean varchar?',
    ]);
  });

  it("refuses settings that contradict each other", () => {
    expect(reference({ type: "uuid", references: "users", onDelete: "set-null" })).toEqual([
      "dbConfig.onDelete: set-null empties the column, so it needs nullable set to true",
    ]);
    expect(reference({ type: "uuid", onDelete: "cascade" })).toEqual([
      "dbConfig.onDelete: does nothing without references, the entity that the field refers to",
    ]);
    expect(reference({ type: "uuid", references: "users", onDelete: "SET NULL", nullable: true })).toEqual([
      'dbConfig.onDelete: must be "restrict", "cascade" or "set-null", not the text "SET NULL"',
    ]);
    expect(reference({ type: "uuid", references: "users" }, { inputOptions: { selectOptions: options } })).toEqual([
      'inputOptions.selectOptions: do nothing with references: the choices are the records of "users"',
    ]);
    expect(reference({ type: "uuid", references: "users" }, { inputOptions: { type: "checkbox" } })).toEqual([
      "inputOptions.type: a checkbox input sends true or false, and a uuid column takes text. Use select or uuid.",
    ]);
    expect(
      problems({ key: "posts", fields: [{ key: "id", dbConfig: { type: "uuid", references: "posts" } }] }),
    ).toEqual([
      'Entity "posts", field "id", dbConfig.references: the id is this record\'s own. Refer to another one in another field, such as "userId".',
    ]);
  });

  it("refuses a title made of fields the entity doesn't have", () => {
    const display = { titleFields: ["name", "surname"] };
    expect(problems({ ...users, display })).toEqual([
      'Entity "users", display.titleFields[1]: there\'s no field "surname"',
    ]);
    expect(problems({ ...users, display: { titleFields: [] } })).toEqual([
      'Entity "users", display.titleFields: can\'t be empty',
    ]);
  });

  it("refuses a title that doesn't tell people which record it is", () => {
    const posts = {
      key: "posts",
      display: { titleFields: ["tags", "author_id", "views"] },
      fields: [
        { key: "title", dbConfig: varchar },
        { key: "views", dbConfig: { type: "integer" } },
        { key: "tags", dbConfig: { type: "jsonb" } },
        { key: "authorId", dbConfig: { type: "uuid", references: "users" } },
      ],
    };
    const why = "doesn't tell people what record this is. Use text, a number or a date.";
    expect(problems(posts, users)).toEqual([
      `Entity "posts", display.titleFields[0]: "tags" holds JSON, which ${why}`,
      `Entity "posts", display.titleFields[1]: "author_id" holds another record's id, which ${why}`,
    ]);
  });

  it("says what to write instead of the relations that never did anything", () => {
    const relation = (key: string, type: string, targetEntityKey: string) => ({
      key,
      type,
      targetEntityKey,
      targetFieldKey: "id",
    });
    const posts = {
      key: "posts",
      fields: [{ key: "authorId", dbConfig: { type: "uuid" } }],
      relations: [
        relation("author", "many-to-one", "users"),
        relation("cover", "one-to-one", "images"),
        relation("comments", "one-to-many", "comments"),
        relation("tags", "many-to-many", "tags"),
        { entity: "users" },
      ],
    };
    const why = "relations aren't used any more. Remove it";
    expect(problems(posts)).toEqual([
      `Entity "posts", relation "author": ${why}, and add "references": "users" to the dbConfig of the field "authorId".`,
      `Entity "posts", relation "cover": ${why}, and add a field: { "key": "coverId", "dbConfig": { "type": "uuid", "references": "images", "unique": true } }`,
      `Entity "posts", relation "comments": ${why}: a field of "comments" with references to "posts" is all it takes.`,
      `Entity "posts", relation "tags": ${why}, and add an entity for the links, with a field that references "posts" and one that references "tags".`,
      `Entity "posts", relations[4]: ${why}, and set references in the dbConfig of a field that holds the other record's id, as in { "type": "uuid", "references": "users" }.`,
    ]);
    expect(problems({ ...posts, relations: [] })).toEqual([]);
  });
});

describe("findEntityProblems reports", () => {
  it("each problem's place in the definition, and in words", () => {
    const tasks = { key: "tasks", fields: [{ key: "title", dbConfig: { type: "string" } }] };
    expect(findEntityProblems([EXAMPLE_DEFINITION, { ...tasks, key: "todo" }])).toEqual([
      {
        entity: 1,
        path: ["fields", 0, "dbConfig", "type"],
        where: 'Entity "todo", field "title", dbConfig.type',
        message: '"string" isn\'t a column type. Did you mean varchar?',
      },
    ]);
    expect(findEntityProblems([tasks], ["entities/tasks.json"])[0].where).toBe(
      'entities/tasks.json, field "title", dbConfig.type',
    );
    expect(problems({ key: "a", "my prop": 1, fields: [] })[0]).toMatch(/^Entity "a", \["my prop"\]: unknown property/);
  });

  it("problems of well-formed fields even when others are misshapen, the entity's own first", () => {
    const found = fieldProblems(
      { key: "status", dbConfig: varchar, inputOptions: { type: "select" } },
      { key: "price", dbConfig: { type: "money" } },
      { key: "price", dbConfig: { type: "float" }, saveOptions: { min: 2, max: 1 } },
    );
    expect(found.map((problem) => problem.split(":")[0])).toEqual([
      'field "status", inputOptions.selectOptions',
      'field "price", dbConfig.type',
      'field "price", saveOptions.min',
    ]);
  });

  it("problems without ever throwing, whatever the JSON", () => {
    fc.assert(
      fc.property(fc.array(arbitraryDefinition, { maxLength: 3 }), (definitions) => {
        const found = findEntityProblems(definitions);
        for (const { entity, message, path, where } of found) {
          expect(message && where).toBeTruthy();
          // A property with the wrong name is reported where it's written.
          const parent = path.slice(0, -1).reduce<any>((value, part) => value[part], definitions[entity]);
          if (message.startsWith("unknown property")) expect(Object.keys(parent)).toContain(path[path.length - 1]);
        }
        // What it accepts, AdminX can use, and keeps accepting once the defaults are filled in.
        if (!found.length) {
          const resolved = (definitions as EntityDefinition[]).map(resolveEntity);
          expect(findEntityProblems(resolved)).toEqual([]);
          expect(resolved.map(resolveEntity)).toEqual(resolved);
        }
      }),
      { numRuns: 500 },
    );
  }, 30_000);
});

describe("findEntityProblems on very long text", () => {
  // The work must grow with the text's length, not with its square, which takes half a minute here. It's measured in CPU
  // time, so a busy computer doesn't fail the test.
  const long = 200_000;
  const cpuSeconds = (work: () => void) => {
    const before = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1_000_000;
  };

  it.each([
    ["a column type", { fields: [{ key: "value", dbConfig: { type: "(".repeat(long) } }] }, 1],
    ["an input type", { fields: [{ key: "value", dbConfig: varchar, inputOptions: { type: "(".repeat(long) } }] }, 1],
    ["a key", { fields: [{ key: "A".repeat(long), dbConfig: varchar }] }, 1],
    [
      "an index on a name like a long key",
      {
        dbConfig: { indexes: [{ fields: [`${"a".repeat(long)}b`] }] },
        fields: [{ key: "a".repeat(long), dbConfig: varchar }],
      },
      2,
    ],
  ])(
    "stays quick: %s",
    (_, definition, count) => {
      let found: unknown[] = [];
      const seconds = cpuSeconds(() => {
        found = findEntityProblems([{ key: "things", ...definition }]);
      });
      expect(found.length).toBe(count);
      expect(seconds).toBeLessThan(2);
    },
    60_000,
  );
});

describe("EntityDefinitionError", () => {
  it("is what defineEntity throws, with every problem in its message", () => {
    const definition = { key: "tasks", fields: [{ key: "title", dbConfig: { type: "string", uniqe: true } }] };
    const attempt = () => defineEntity(definition as never);
    expect(attempt).toThrow(EntityDefinitionError);
    expect(attempt).toThrow(
      [
        "2 problems in the entity definitions:",
        '- Entity "tasks", field "title", dbConfig.uniqe: unknown property. Did you mean "unique"?',
        '- Entity "tasks", field "title", dbConfig.type: "string" isn\'t a column type. Did you mean varchar?',
      ].join("\n"),
    );
  });

  it("is a single line for a single problem", () => {
    const [problem] = findEntityProblems([{ key: "tasks" }]);
    const error = new EntityDefinitionError([problem]);
    expect(error.message).toBe(`Entity "tasks", fields: ${problem.message}`);
    expect(error).toMatchObject({ name: "EntityDefinitionError", problems: [problem] });
  });
});

describe("findEntityWarnings", () => {
  it("warns about required hidden or read-only fields that the create form leaves out", () => {
    const tickets = defineEntity({
      key: "tickets",
      fields: [
        { key: "subject", dbConfig: { type: "varchar" } },
        { key: "source", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
        { key: "reference", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
      ],
    });
    expect(findEntityWarnings([tickets])).toEqual([
      'tickets, field "source": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.',
      'tickets, field "reference": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.',
    ]);
  });

  it("does not warn for nullable fields, defaults, generated ids, or autoTimestamp fields", () => {
    const tickets = defineEntity({
      key: "tickets",
      dbConfig: { timestamps: true },
      fields: [
        { key: "id", dbConfig: { type: "integer" } },
        { key: "subject", dbConfig: { type: "varchar" } },
        { key: "source", dbConfig: { type: "varchar", nullable: true }, inputOptions: { hidden: true } },
        { key: "channel", dbConfig: { type: "varchar", default: "web" }, inputOptions: { hidden: true } },
        { key: "reference", dbConfig: { type: "varchar", nullable: true }, inputOptions: { readOnly: true } },
        { key: "code", dbConfig: { type: "varchar", default: "AUTO" }, inputOptions: { readOnly: true } },
        { key: "loggedAt", dbConfig: { type: "timestamptz", autoTimestamp: "create" }, inputOptions: { hidden: true } },
      ],
    });
    expect(findEntityWarnings([tickets])).toEqual([]);
  });
});
