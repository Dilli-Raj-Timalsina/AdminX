import { defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";

import { type ListState, listQuery, readListState } from "@/lib/list-state";

const users = defineEntity({ key: "users", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });
const options = [
  { label: "New", value: "new" },
  { label: "Used", value: "used" },
];
const books = defineEntity({
  key: "books",
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    { key: "state", dbConfig: { type: "varchar" }, inputOptions: { selectOptions: options } },
    { key: "tags", dbConfig: { type: "jsonb" }, inputOptions: { selectOptions: options } },
    { key: "price", dbConfig: { type: "float" } },
    { key: "stock", dbConfig: { type: "smallint", nullable: true } },
    { key: "inPrint", dbConfig: { type: "boolean" } },
    { key: "publishedOn", dbConfig: { type: "date" } },
    { key: "seenAt", dbConfig: { type: "timestamptz" } },
    { key: "authorId", dbConfig: { type: "uuid", references: "users" } },
  ],
});
const counters = defineEntity({ key: "counters", fields: [{ key: "hits", dbConfig: { type: "integer" } }] });
const entities = [users, books, counters];

const read = (query: string, entity = books) => readListState(entity, entities, query);
const asOpened: ListState = { pagination: { pageIndex: 0, pageSize: 25 }, sorting: [], search: "", filters: {} };

describe("a list's state in the URL", () => {
  it("is there and back again, and empty for a list as it first opens", () => {
    expect(listQuery(books, entities, asOpened)).toBe("");
    expect(read("")).toEqual(asOpened);
    const state: ListState = {
      pagination: { pageIndex: 2, pageSize: 50 },
      sorting: [
        { id: "author_id", desc: true },
        { id: "title", desc: false },
      ],
      search: "50% & más, +1 %41",
      filters: { "title[contains]": ["a,b"], "state[in]": ["new", "used"], "stock[null]": ["true"] },
    };
    const query = listQuery(books, entities, state);
    // As the API takes it: pages count from 1, and a column that refers to a record is sorted by its name.
    expect(Object.fromEntries(new URLSearchParams(query))).toMatchObject({
      page: "3",
      pageSize: "50",
      sort: "-author,title",
    });
    expect(read(`?${query}`)).toEqual(state);
  });

  it("ignores pages and page sizes that the panel doesn't have", () => {
    for (const page of ["0", "-1", "1.5", "x", "", "1e400", "99999999999999999999"]) {
      expect(read(`?page=${page}`), page).toEqual(asOpened);
    }
    for (const size of ["0", "26", "1000", "x", "-10"]) expect(read(`?pageSize=${size}`), size).toEqual(asOpened);
    expect(read("?pageSize=100").pagination.pageSize).toBe(100);
  });

  it("ignores columns that can't be sorted, and those that are there already", () => {
    expect(read("?sort=nope,tags,-price,price,,-,state").sorting).toEqual([
      { id: "price", desc: true },
      { id: "state", desc: false },
    ]);
    expect(read("?sort=author_id").sorting).toEqual(read("?sort=author").sorting);
    expect(read("?sort=id,title,state,price,stock,in_print").sorting).toHaveLength(5);
  });

  it("searches for what the API takes, where there's something to search in", () => {
    expect(read(`?search=%20a%00b%20${"x".repeat(300)}`).search).toMatch(/^ab x{197}$/);
    expect(read("?search=ada", counters).search).toBe("");
  });

  it("reads lists as the API does", () => {
    expect(read("?state[in]=new,used").filters).toEqual({ "state[in]": ["new", "used"] });
    expect(read("?state[in]=new&state[in]=used").filters).toEqual({ "state[in]": ["new", "used"] });
    expect(read("?price[gte]=1&price[gte]=2").filters).toEqual({ "price[gte]": ["1"] });
  });

  it("leaves out filters that the API would refuse", () => {
    const refused = [
      "nope[eq]=1",
      "title[gte]=a",
      "title[contains]=%00",
      `title[contains]=${"x".repeat(201)}`,
      "tags[has]=old",
      "price[gte]=cheap",
      "price[gte]=1e999",
      "stock[eq]=1.5",
      "stock[eq]=99999",
      "stock[null]=maybe",
      "in_print[eq]=yes",
      "published_on[gte]=2025-02-30",
      "published_on[gte]=01/02/2025",
      "seen_at[lte]=yesterday",
      "author_id[eq]=1",
    ];
    for (const query of refused) expect(read(`?${query}`).filters, query).toEqual({});
    const taken = {
      "tags[has]": ["new"],
      "price[lte]": ["-1.5"],
      "stock[eq]": ["7"],
      "in_print[eq]": ["false"],
      "published_on[gte]": ["2025-01-31"],
      "seen_at[gte]": ["2025-01-31T03:45:00.000Z"],
      "seen_at[lte]": ["2025-01-31T09:30"],
    };
    expect(read(listQuery(books, entities, { ...asOpened, filters: taken })).filters).toEqual(taken);
    // The rest of a list stays.
    expect(read("?tags[has]=old,used").filters).toEqual({ "tags[has]": ["used"] });
  });
});
