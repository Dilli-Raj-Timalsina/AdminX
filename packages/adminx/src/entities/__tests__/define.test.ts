import { describe, expect, it } from "vitest";

import { defineEntity } from "../define";
import { toLabel, toSnakeCase } from "../resolve";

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
