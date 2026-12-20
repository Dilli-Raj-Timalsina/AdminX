import { describe, expect, it } from "vitest";

import { parseQuery } from "../query";

const parse = (search: string) => JSON.parse(JSON.stringify(parseQuery({ url: `/api/books${search}` })));

describe("parseQuery", () => {
  it("reads plain keys, and repeated keys as arrays", () => {
    expect(parse("?page=2&sort=-price,title&search=dune")).toEqual({ page: "2", sort: "-price,title", search: "dune" });
    expect(parse("?genre=fiction&genre=science")).toEqual({ genre: ["fiction", "science"] });
    expect(parse("")).toEqual({});
  });

  it("reads operators in brackets as an object for the column", () => {
    expect(parse("?price[gte]=10&price[lte]=20&role[in]=admin,user")).toEqual({
      price: { gte: "10", lte: "20" },
      role: { in: "admin,user" },
    });
  });

  it("decodes keys and values", () => {
    expect(parse("?title%5Bcontains%5D=caf%C3%A9+au+lait")).toEqual({ title: { contains: "café au lait" } });
  });

  it("keeps the first form when a column is given both plainly and with operators", () => {
    expect(parse("?price=1&price[gte]=2")).toEqual({ price: "1" });
    expect(parse("?price[gte]=2&price=1")).toEqual({ price: { gte: "2" } });
  });

  it("ignores keys that could reach an object's prototype", () => {
    const query = parseQuery({ url: "/?__proto__[polluted]=yes&constructor=x&price[__proto__]=1&pages=3" });
    expect(Object.keys(query)).toEqual(["pages"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("takes keys with other bracket shapes as they are", () => {
    expect(parse("?tags[]=a&a[b][c]=d")).toEqual({ "tags[]": "a", "a[b][c]": "d" });
  });
});
