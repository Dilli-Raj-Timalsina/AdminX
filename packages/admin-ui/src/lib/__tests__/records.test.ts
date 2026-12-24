import { defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";

import { defaultSort, describeRow, idOf, includeOf, labelOf, nameOf } from "@/lib/records";

const people = defineEntity({
  key: "people",
  display: { singularName: "Person" },
  dbConfig: { timestamps: true },
  fields: [
    { key: "firstName", dbConfig: { type: "varchar" } },
    { key: "lastName", dbConfig: { type: "varchar" } },
    {
      key: "role",
      dbConfig: { type: "varchar" },
      inputOptions: { selectOptions: [{ label: "Engineer", value: "eng" }] },
    },
    { key: "isActive", dbConfig: { type: "boolean" } },
    { key: "secret", dbConfig: { type: "varchar", nullable: true }, inputOptions: { hidden: true } },
    { key: "city", dbConfig: { type: "varchar", nullable: true } },
    { key: "floor", dbConfig: { type: "integer" } },
    { key: "email", dbConfig: { type: "varchar", unique: true } },
    { key: "settings", dbConfig: { type: "jsonb" } },
  ],
});
/** Nothing names an order, and its id is in a column with another name. */
const orders = defineEntity({
  key: "orders",
  dbConfig: { timestamps: true },
  fields: [
    { key: "id", dbConfig: { type: "integer", columnName: "number" } },
    { key: "personId", dbConfig: { type: "uuid", references: "people" } },
    { key: "total", dbConfig: { type: "float" } },
    { key: "placedOn", dbConfig: { type: "date", nullable: true } },
  ],
});
const counters = defineEntity({ key: "counters", fields: [] });
const books = defineEntity({
  key: "books",
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    { key: "genre", dbConfig: { type: "varchar" } },
    { key: "pages", dbConfig: { type: "integer" } },
    { key: "authorId", dbConfig: { type: "uuid", references: "people" } },
    { key: "isbn", dbConfig: { type: "varchar", unique: true } },
  ],
});
const entities = [people, orders, counters, books];

const ada = {
  id: "p1",
  first_name: "Ada",
  last_name: "Lovelace",
  role: "eng",
  is_active: true,
  secret: "xyz",
  city: null,
  floor: 0,
  email: "ada@example.com",
  settings: { theme: "dark" },
  created_at: "2026-01-02T03:04:05Z",
};
const order = { number: 7, person_id: "p1", total: 120.5, placed_on: null, created_at: "2026-01-02T03:04:05Z" };

describe("what stands for a record", () => {
  it("is its name, with a few values that tell it from others: what's unique first", () => {
    expect(labelOf(people, ada)).toBe("Ada Lovelace");
    expect(describeRow(people, ada)).toBe("ada@example.com · Engineer · 0");
    expect(nameOf(people, ada)).toBe("Ada Lovelace");
  });

  it("has the names of the records that were read with it before its ordinary values, as a search finds it by them", () => {
    const book = { id: "b1", title: "Notes", genre: "Science", pages: 66, author_id: "p1", isbn: "978-1" };
    expect(describeRow(books, { ...book, author: ada }, entities)).toBe("978-1 · Ada Lovelace · Science");
    expect(describeRow(books, { ...book, author: null }, entities)).toBe("978-1 · Science · 66");
  });

  it("is its values when nothing names it, with the names of the records that were read with it", () => {
    expect(labelOf(orders, order, entities)).toBe("120.5");
    expect(labelOf(orders, { ...order, person: ada }, entities)).toBe("Ada Lovelace · 120.5");
    expect(describeRow(orders, order, entities)).toBe("7");
    expect(nameOf(orders, order)).toBe("this order");
  });

  it("is its id when there's nothing else", () => {
    expect(labelOf(counters, { id: "c1" })).toBe("c1");
    expect(describeRow(counters, { id: "c1" })).toBe("");
    expect(idOf(counters, { id: "c1" })).toBe("c1");
    expect(idOf(orders, order)).toBe("7");
  });
});

describe("a list to choose a record from", () => {
  it("is in the order of the names, or has the latest first", () => {
    expect(defaultSort(people)).toBe("first_name,last_name");
    expect(defaultSort(orders)).toBe("-created_at");
    expect(defaultSort(counters)).toBeUndefined();
  });

  it("reads the records with a name that its records refer to", () => {
    expect(includeOf(orders, entities)).toBe("person");
    expect(includeOf(people, entities)).toBeUndefined();
  });
});
