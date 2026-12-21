import { describe, expect, it } from "vitest";

import { INPUT_TYPES_BY_DB_TYPE, defineEntity, isInputTypeAllowed, toLabel, toSnakeCase } from "../define";
import type { IDbColumnType } from "../types";

describe("defineEntity", () => {
  const products = defineEntity({
    key: "BlogPosts",
    fields: [
      { key: "title", dbConfig: { type: "varchar" }, inputOptions: { required: true } },
      { key: "isPublished", dbConfig: { type: "boolean" } },
      { key: "body", dbConfig: { type: "text", nullable: true } },
      {
        key: "status",
        dbConfig: { type: "varchar" },
        inputOptions: { selectOptions: [{ label: "Draft", value: "draft" }] },
      },
      { key: "tags", dbConfig: { type: "jsonb" }, inputOptions: { selectOptions: [{ label: "News", value: "news" }] } },
      { key: "authorId", dbConfig: { type: "uuid", nullable: true } },
    ],
  });

  it("names the table and columns in snake_case", () => {
    expect(products.dbConfig.tableName).toBe("blog_posts");
    expect(products.fields.map((field) => field.dbConfig.columnName)).toEqual([
      "id",
      "title",
      "is_published",
      "body",
      "status",
      "tags",
      "author_id",
    ]);
  });

  it("adds a read-only uuid primary key when no field is the id", () => {
    expect(products.fields[0]).toEqual({
      key: "id",
      dbConfig: { columnName: "id", type: "uuid" },
      inputOptions: { type: "uuid", label: "ID", readOnly: true },
    });
  });

  it("labels fields and picks their inputs from the column type", () => {
    const inputs = products.fields.map((field) => [field.inputOptions.label, field.inputOptions.type]);
    expect(inputs).toEqual([
      ["ID", "uuid"],
      ["Title", "text"],
      ["Is published", "checkbox"],
      ["Body", "textarea"],
      ["Status", "select"],
      ["Tags", "multi-select"],
      ["Author ID", "uuid"],
    ]);
    expect(products.fields[1].inputOptions.required).toBe(true);
  });

  it("names the entity from its key", () => {
    expect(products.display).toEqual({ pluralName: "Blog posts", singularName: "Blog post" });
    expect(products.relations).toEqual([]);
  });

  it("keeps what the definition sets", () => {
    const users = defineEntity({
      key: "people",
      dbConfig: { tableName: "users" },
      display: { singularName: "Person", pluralName: "People" },
      fields: [
        {
          key: "id",
          dbConfig: { columnName: "id", type: "integer" },
          inputOptions: { type: "number", label: "Number" },
        },
        { key: "email", dbConfig: { columnName: "mail", type: "varchar" }, inputOptions: { label: "E-mail" } },
      ],
    });
    expect(users.dbConfig.tableName).toBe("users");
    expect(users.display).toEqual({ singularName: "Person", pluralName: "People" });
    expect(users.fields.map((field) => [field.dbConfig.columnName, field.inputOptions.label])).toEqual([
      ["id", "Number"],
      ["mail", "E-mail"],
    ]);
    // A generated integer primary key is read-only unless the definition says otherwise.
    expect(users.fields[0].inputOptions.readOnly).toBe(true);
  });
});

describe("names", () => {
  it.each([
    ["isActive", "is_active"],
    ["BlogPosts", "blog_posts"],
    ["HTMLPage", "html_page"],
    ["already_snake", "already_snake"],
  ])("%s in snake_case is %s", (name, expected) => {
    expect(toSnakeCase(name)).toBe(expected);
  });

  it.each([
    ["publishedOn", "Published on"],
    ["author_id", "Author ID"],
    ["isbn", "ISBN"],
  ])("%s as a label is %s", (name, expected) => {
    expect(toLabel(name)).toBe(expected);
  });
});

describe("INPUT_TYPES_BY_DB_TYPE", () => {
  it("starts each column type's list with the input defineEntity picks by default", () => {
    for (const [type, inputs] of Object.entries(INPUT_TYPES_BY_DB_TYPE)) {
      const entity = defineEntity({
        key: "things",
        fields: [{ key: "value", dbConfig: { type: type as IDbColumnType } }],
      });
      expect(entity.fields.find((field) => field.key === "value")?.inputOptions.type).toBe(inputs[0]);
    }
  });

  it("allows a select only on text columns and a multi-select only on jsonb", () => {
    expect(isInputTypeAllowed("varchar", "select")).toBe(true);
    expect(isInputTypeAllowed("text", "select")).toBe(true);
    expect(isInputTypeAllowed("jsonb", "multi-select")).toBe(true);
    expect(isInputTypeAllowed("uuid", "select")).toBe(false);
    expect(isInputTypeAllowed("integer", "select")).toBe(false);
    expect(isInputTypeAllowed("varchar", "multi-select")).toBe(false);
  });

  it("refuses inputs that don't match the column", () => {
    expect(isInputTypeAllowed("integer", "textarea")).toBe(false);
    expect(isInputTypeAllowed("varchar", "checkbox")).toBe(false);
    expect(isInputTypeAllowed("uuid", "text")).toBe(false);
    expect(isInputTypeAllowed("varchar", "uuid")).toBe(false);
  });
});