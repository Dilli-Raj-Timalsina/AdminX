import { describe, expect, it } from "vitest";

import { COLUMN_INPUT_TYPES, defineEntity } from "../define";
import type { IDbColumnType, IEntity } from "../types";
import { assertValidEntities, findEntityProblems, identifierProblem } from "../utils";

const books = defineEntity({
  key: "books",
  dbConfig: { indexes: [{ fields: ["title"], unique: false }] },
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    {
      key: "genre",
      dbConfig: { type: "varchar" },
      inputOptions: { selectOptions: [{ label: "Fiction", value: "f" }] },
    },
    { key: "formats", dbConfig: { type: "jsonb" }, inputOptions: { selectOptions: [{ label: "E-book", value: "e" }] } },
  ],
});

/** `books` with its fields changed. Field 0 is the generated id. */
const withFields = (change: (fields: IEntity["fields"]) => IEntity["fields"]): IEntity => ({
  ...books,
  fields: change(books.fields.map((field) => ({ ...field, dbConfig: { ...field.dbConfig } }))),
});

describe("identifierProblem", () => {
  it("accepts plain identifiers up to 63 characters", () => {
    for (const name of ["books", "blog_posts", "_draft", "isbn13", "a".repeat(63)]) {
      expect(identifierProblem(name)).toBeUndefined();
    }
  });

  it("says what is wrong with other names", () => {
    expect(identifierProblem("")).toBe("is empty");
    for (const name of ["blog posts", "blog-posts", "1st", "posts;", 'a"b', "café"]) {
      expect(identifierProblem(name)).toMatch(/only letters, digits and underscores/);
    }
    expect(identifierProblem("a".repeat(64))).toBe("is 64 characters long, and may have at most 63");
  });
});

describe("findEntityProblems", () => {
  it("finds nothing wrong with valid entities", () => {
    expect(findEntityProblems([books])).toEqual([]);
  });

  it("reports every problem, with the entity, field and property to fix", () => {
    const entity: IEntity = {
      ...withFields(([, title, genre, formats]) => [
        { ...title, dbConfig: { ...title.dbConfig, columnName: "blog title" } },
        { ...genre, dbConfig: { ...genre.dbConfig, columnName: "title" } },
        { ...genre, key: "genre2", dbConfig: { ...genre.dbConfig, columnName: "title" } },
        { ...formats, dbConfig: { ...formats.dbConfig, type: "varchar" } },
        {
          ...formats,
          key: "tags",
          dbConfig: { ...formats.dbConfig, columnName: "tags" },
          inputOptions: {
            ...formats.inputOptions,
            selectOptions: [],
          },
        },
        { ...title, key: "when", dbConfig: { columnName: "when", type: "boolean", autoTimestamp: "create" } },
      ]),
      dbConfig: {
        tableName: "x".repeat(64),
        indexes: [
          { fields: [], unique: false },
          { fields: ["colour"], unique: false },
        ],
      },
    };

    expect(findEntityProblems([entity]).map(({ message, ...where }) => where)).toEqual([
      { entity: 0, property: "tableName" },
      { entity: 0, property: "fields" },
      { entity: 0, field: 0, property: "columnName" },
      { entity: 0, field: 2, property: "columnName" },
      { entity: 0, field: 3, property: "inputType" },
      { entity: 0, field: 4, property: "selectOptions" },
      { entity: 0, field: 5, property: "type" },
      { entity: 0, property: "indexes" },
      { entity: 0, property: "indexes" },
    ]);
    expect(findEntityProblems([entity]).map((problem) => problem.message)).toEqual([
      `Invalid SQL identifier: "${"x".repeat(64)}". A table name is 64 characters long, and may have at most 63.`,
      'Entity "books" must define a field with key "id" (its primary key)',
      'Invalid SQL identifier: "blog title". A column name may use only letters, digits and underscores, and must start with a letter or _.',
      'Entity "books" has two fields using the column "title"',
      'Entity "books" uses a multi-select input on "formats", which needs a jsonb column and selectOptions',
      'Entity "books" uses a multi-select input on "tags", which needs a jsonb column and selectOptions',
      'Entity "books" sets autoTimestamp on "when", which needs a date, timestamp or timestamptz column',
      'Entity "books" has an index with no fields',
      'Entity "books" has an index on unknown field "colour"',
    ]);
  });

  it("reports a table name another entity already uses, at the second entity", () => {
    expect(findEntityProblems([books, { ...books, key: "more_books" }])).toEqual([
      { entity: 1, property: "tableName", message: 'Two entities use the table name "books"' },
    ]);
  });

  it("is what assertValidEntities throws, first problem first", () => {
    expect(() => assertValidEntities([books])).not.toThrow();
    const noId = withFields(([, ...rest]) => rest);
    expect(() => assertValidEntities([noId])).toThrow('Entity "books" must define a field with key "id"');
  });
});

describe("COLUMN_INPUT_TYPES", () => {
  const types = Object.keys(COLUMN_INPUT_TYPES) as IDbColumnType[];

  it("lists defineEntity's default input first", () => {
    for (const type of types) {
      const [, field] = defineEntity({ key: "things", fields: [{ key: "value", dbConfig: { type } }] }).fields;
      expect(field.inputOptions.type, type).toBe(COLUMN_INPUT_TYPES[type][0]);
    }
  });

  it("offers a select only for text columns, and a multi-select only for jsonb", () => {
    const offering = (input: string) => types.filter((type) => COLUMN_INPUT_TYPES[type].includes(input as never));
    expect(offering("select")).toEqual(["char", "varchar", "text"]);
    expect(offering("multi-select")).toEqual(["jsonb"]);
  });

  it("gives every pair it lists a definition that AdminX accepts", () => {
    for (const type of types) {
      for (const input of COLUMN_INPUT_TYPES[type]) {
        const entity = defineEntity({
          key: "things",
          fields: [
            {
              key: "value",
              dbConfig: { type },
              inputOptions: { type: input as never, selectOptions: [{ label: "A", value: "a" }] },
            },
          ],
        });
        expect(findEntityProblems([entity]), `${type} with ${input}`).toEqual([]);
      }
    }
  });
});
