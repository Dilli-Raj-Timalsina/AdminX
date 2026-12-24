import { describe, expect, it } from "vitest";

import { defineEntity } from "../define";
import {
  canRefuseDeletion,
  describeDeletion,
  namedReferencesOf,
  referencesOf,
  referrersOf,
  searchesOf,
  titleFieldsOf,
  titleOf,
  withoutId,
} from "../references";
import type { EntityDefinition, FieldDefinition, IDbColumnType } from "../types";

const entity = (key: string, fields: Record<string, FieldDefinition["dbConfig"] | IDbColumnType>) =>
  defineEntity({
    key,
    fields: Object.entries(fields).map(([name, config]) => ({
      key: name,
      dbConfig: typeof config === "string" ? { type: config } : config,
    })),
  });
const to = (references: string, more: Partial<FieldDefinition["dbConfig"]> = {}): FieldDefinition["dbConfig"] => ({
  type: "uuid",
  references,
  ...more,
});

describe("withoutId", () => {
  it.each([
    ["author_id", "author"],
    ["authorId", "author"],
    ["authorID", "author"],
    ["created_by", "created_by"],
    ["paid", "paid"],
    ["_id", "_id"],
    ["Id", "Id"],
  ])("makes %s into %s", (name, expected) => {
    expect(withoutId(name)).toBe(expected);
  });
});

describe("referencesOf", () => {
  const users = entity("users", { name: "varchar" });

  it("names each record after its column, and never like another column", () => {
    const posts = entity("posts", {
      author: "varchar",
      authorId: to("users"),
      createdBy: to("users"),
      parentId: to("posts"),
      parent_record: "varchar",
      title: "varchar",
      missingId: to("nowhere"),
    });
    const names = referencesOf(posts, [users, posts]).map(({ field, target, name }) => [field.key, target.key, name]);
    expect(names).toEqual([
      ["authorId", "users", "author_record"], // The column author has the name already.
      ["createdBy", "users", "created_by_record"],
      ["parentId", "posts", "parent"],
    ]);
  });

  it("gives two fields that would share a name different ones", () => {
    const pairs = defineEntity({
      key: "pairs",
      fields: [
        { key: "a", dbConfig: to("users", { columnName: "one_id" }) },
        { key: "b", dbConfig: to("users", { columnName: "oneId" }) },
      ],
    });
    expect(referencesOf(pairs, [users]).map(({ name }) => name)).toEqual(["one", "one_record"]);
  });

  it("is what referrersOf finds from the other side", () => {
    const posts = entity("posts", { authorId: to("users"), editorId: to("users"), title: "varchar" });
    expect(referrersOf(users, [users, posts]).map(({ entity, field }) => [entity.key, field.key])).toEqual([
      ["posts", "authorId"],
      ["posts", "editorId"],
    ]);
    expect(referrersOf(posts, [users, posts])).toEqual([]);
  });
});

describe("a record's title", () => {
  const titles = (fields: Parameters<typeof entity>[1], display?: EntityDefinition["display"]) =>
    titleFieldsOf({ ...entity("things", fields), ...(display && { display: display as never }) }).map(({ key }) => key);

  it("is made of the fields that the definition chose, by key or by column", () => {
    const fields = { name: "varchar", firstName: "varchar", price: "float" } as const;
    expect(titles(fields, { titleFields: ["first_name", "price"] })).toEqual(["firstName", "price"]);
  });

  it("is a field with a telling name, or else the first text", () => {
    expect(titles({ bio: "text", title: "varchar", name: "varchar" })).toEqual(["name"]);
    expect(titles({ bio: "text", title: "varchar" })).toEqual(["title"]);
    expect(titles({ email: "varchar", firstName: "varchar", lastName: "varchar" })).toEqual(["firstName", "lastName"]);
    expect(titles({ firstName: "varchar", nickname: "varchar" })).toEqual(["firstName"]);
    expect(titles({ price: "float", code: "char", email: "varchar" })).toEqual(["code"]);
  });

  it("isn't a choice from a list, or another record's id", () => {
    const orders = defineEntity({
      key: "orders",
      fields: [
        { key: "id", dbConfig: { type: "varchar" } },
        {
          key: "status",
          dbConfig: { type: "varchar" },
          inputOptions: { selectOptions: [{ label: "New", value: "new" }] },
        },
        { key: "couponId", dbConfig: { type: "varchar", references: "coupons" } },
        { key: "total", dbConfig: { type: "float" } },
      ],
    });
    expect(titleFieldsOf(orders)).toEqual([]);
    expect(titleOf(orders, { id: "A-1", status: "new", coupon_id: "XMAS" })).toBe("A-1");
  });

  it("joins the values there are, with the labels of choices, and falls back to the id", () => {
    const people = defineEntity({
      key: "people",
      display: { titleFields: ["firstName", "lastName", "role"] },
      fields: [
        { key: "firstName", dbConfig: { type: "varchar" } },
        { key: "lastName", dbConfig: { type: "varchar", nullable: true } },
        {
          key: "role",
          dbConfig: { type: "varchar" },
          inputOptions: { selectOptions: [{ label: "(admin)", value: "admin" }] },
        },
      ],
    });
    expect(titleOf(people, { id: "1", first_name: "Ada", last_name: "Lovelace", role: "admin" })).toBe(
      "Ada Lovelace (admin)",
    );
    expect(titleOf(people, { id: "1", first_name: "Ada", last_name: null, role: "other" })).toBe("Ada other");
    expect(titleOf(people, { id: "1", first_name: "", last_name: null })).toBe("1");
    expect(titleOf(people, {})).toBe("");
  });
});

describe("searchesOf", () => {
  const users = entity("users", { name: "varchar" });
  const readings = entity("readings", { value: "float" });
  const names = (searched: ReturnType<typeof entity>, others: ReturnType<typeof entity>[]) =>
    searchesOf(searched, others).map(({ name }) => name);

  it("looks in the text columns and in the names of the records referred to, where they have one", () => {
    const posts = entity("posts", {
      title: "varchar",
      views: "integer",
      authorId: to("users"),
      createdBy: to("users"),
      readingId: to("readings"),
    });
    const entities = [users, readings, posts];
    expect(names(posts, entities)).toEqual(["title", "author", "created_by_record"]);
    expect(namedReferencesOf(posts, entities).map(({ name }) => name)).toEqual(["author", "created_by_record"]);
    expect(names(readings, entities)).toEqual([]);
  });

  it("also looks in what names a record when that's a number or a date, once each", () => {
    const fields = { note: "varchar", number: "integer", total: "float" } as const;
    const invoices = { ...entity("invoices", fields), display: { singularName: "", pluralName: "" } };
    expect(names(invoices, [])).toEqual(["note"]);
    const titled = { ...invoices, display: { ...invoices.display, titleFields: ["number", "note"] } };
    expect(names(titled, [])).toEqual(["note", "number"]);
  });
});

describe("describeDeletion", () => {
  const users = entity("users", { name: "varchar" });

  it("is empty for an entity that nothing refers to", () => {
    expect(describeDeletion(users, [users, entity("posts", { title: "varchar" })])).toEqual([]);
  });

  it("says what keeps a record, what goes with it, and what stays without it", () => {
    const entities = [
      users,
      entity("invoices", { userId: to("users") }),
      entity("posts", { authorId: to("users", { onDelete: "cascade" }) }),
      entity("sessions", { userId: to("users", { onDelete: "cascade" }) }),
      entity("books", { ownerId: to("users", { onDelete: "set-null", nullable: true }) }),
    ];
    expect(describeDeletion(users, entities)).toEqual([
      "It can't be deleted while invoices refer to it.",
      "The posts and sessions that belong to it are deleted too.",
      "The books that refer to it stay, without it.",
    ]);
  });

  it("follows the records that go with it, also in circles", () => {
    const posts = entity("posts", { authorId: to("users", { onDelete: "cascade" }) });
    const comments = entity("comments", {
      postId: to("posts", { onDelete: "cascade" }),
      parentId: to("comments", { onDelete: "cascade", nullable: true }),
    });
    const reports = entity("reports", { commentId: to("comments") });
    expect(describeDeletion(users, [users, posts, comments, reports])).toEqual([
      "It can't be deleted while reports refer to it, or to a record that's deleted with it.",
      "The posts and comments that belong to it are deleted too.",
    ]);
    const folders = entity("folders", { parentId: to("folders", { nullable: true }) });
    expect(describeDeletion(folders, [folders])).toEqual(["It can't be deleted while other folders refer to it."]);
  });

  it("tells whether a deletion can be refused, also by the records of those that go with it", () => {
    const posts = entity("posts", { authorId: to("users", { onDelete: "cascade" }) });
    const reports = entity("reports", { postId: to("posts") });
    expect(canRefuseDeletion(users, [users, posts])).toBe(false);
    expect(canRefuseDeletion(users, [users, posts, reports])).toBe(true);
    expect(canRefuseDeletion(reports, [users, posts, reports])).toBe(false);
  });
});
