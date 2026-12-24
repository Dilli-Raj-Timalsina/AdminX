import { describe, expect, it } from "vitest";

import { exampleEntities as entityList } from "@/__tests__/example-entities";
import { SignupEntity } from "@/__tests__/fixtures";
import { describeEntity } from "@/mcp/server";
import { generateOpenApiDocument } from "../document";

describe("OpenAPI document", () => {
  const document = generateOpenApiDocument(entityList);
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

  it("states the rules in saveOptions, on what clients send", () => {
    const signups = generateOpenApiDocument([SignupEntity]).paths["/api/signups"] as Record<string, any>;
    const body = signups.post.requestBody.content["application/json"].schema;
    expect(body.properties).toMatchObject({
      name: { type: "string", minLength: 2, maxLength: 40 },
      email: { type: "string", format: "email", maxLength: 255 },
      website: { type: "string", format: "uri" },
      seats: { type: "integer", minimum: 2, maximum: 8 },
      code: { type: "string", pattern: "^(AB|CD)-\\d+$" },
    });
    // Older rows may not follow a new rule, so the responses don't promise it.
    expect(JSON.stringify(signups.post.responses)).not.toContain('"minimum":2');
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

  it("names each operation after its MCP tool", () => {
    const operations = Object.values(document.paths).flatMap((item) =>
      Object.values(item ?? {}).map((operation) => (operation as { operationId?: string }).operationId),
    );
    expect(new Set(operations).size).toBe(operations.length);
    expect(operations).toContain("health_check");
    const books = Object.entries(document.paths)
      .filter(([path]) => path.startsWith("/api/books"))
      .flatMap(([, item]) =>
        Object.values(item ?? {}).map((operation) => (operation as { operationId?: string }).operationId),
      );
    expect(books.sort()).toEqual(describeEntity(entityList.find((entity) => entity.key === "books")!).tools.sort());
  });

  it("lists the paging, sort and search parameters after the filters", () => {
    expect(parameters.slice(-4).map(({ name }) => name)).toEqual(["page", "pageSize", "sort", "search"]);
  });
});
