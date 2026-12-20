import { describe, expect, it } from "vitest";

import { generateOpenAPIDocument } from "../open-api-document-generator";

describe("OpenAPI document", () => {
  const document = generateOpenAPIDocument();
  const parameters = (document.paths["/api/books"]?.get?.parameters ?? []) as Array<Record<string, any>>;
  const parameter = (name: string) => parameters.find((candidate) => candidate.name === name);

  it("lists a query parameter for each column filter operator, named as clients send it", () => {
    expect(parameter("price")).toMatchObject({ in: "query", required: false, schema: { type: "number" } });
    expect(parameter("price[gte]")).toMatchObject({
      in: "query",
      required: false,
      description: "Price: Greater than or equal to this value.",
      schema: { type: "number" },
    });
    expect(parameter("pages[in]")).toMatchObject({
      style: "form",
      explode: false,
      schema: { type: "array", items: { type: "integer" }, maxItems: 100 },
    });
    expect(parameter("published_on[null]")).toMatchObject({ schema: { type: "string", enum: ["true", "false"] } });
  });

  it("names a column's default operator after the column alone", () => {
    expect(parameter("price[eq]")).toBeUndefined();
    expect(parameter("formats[has]")).toBeUndefined();
    expect(parameter("formats")).toMatchObject({
      style: "form",
      explode: false,
      schema: { type: "array", items: { enum: ["hardcover", "paperback", "ebook", "audiobook"] } },
    });
    // A jsonb column that isn't a multi-select has no default operator, only null.
    expect(parameter("details")).toBeUndefined();
    expect(parameter("details[null]")).toBeDefined();
  });

  it("documents the aggregate endpoint with its parameters", () => {
    const aggregate = document.paths["/api/books/aggregate"]?.get;
    const names = ((aggregate?.parameters ?? []) as Array<Record<string, any>>).map(({ name }) => name);
    expect(names).toEqual(
      expect.arrayContaining(["price[gte]", "groupBy", "sum", "avg", "min", "max", "sort", "limit"]),
    );
    expect(aggregate?.summary).toBe("Aggregate Books");
  });

  it("lists the paging, sort and search parameters after the filters", () => {
    expect(parameters.slice(-4).map(({ name }) => name)).toEqual(["page", "pageSize", "sort", "search"]);
  });
});
