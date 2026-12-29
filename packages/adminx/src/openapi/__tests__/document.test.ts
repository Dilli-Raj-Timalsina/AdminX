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

  it("documents the export with the list's parameters but its pages, and the import with its file", () => {
    const names = (document.paths["/api/books/export"].get.parameters as Array<{ name: string }>).map(
      ({ name }) => name,
    );
    expect(names).toEqual(
      parameters.map(({ name }) => name).filter((name) => !["page", "pageSize", "include"].includes(name)),
    );
    expect(document.paths["/api/books/export"].get.responses["200"].content).toEqual({
      "text/csv": { schema: { type: "string" } },
    });
    const { post } = document.paths["/api/books/import"];
    expect(post.requestBody).toMatchObject({ required: true, content: { "text/csv": { schema: { type: "string" } } } });
    expect(post.parameters).toEqual([
      expect.objectContaining({ name: "existing", schema: expect.objectContaining({ enum: ["refuse", "update"] }) }),
    ]);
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
    const { tools } = describeEntity(entityList.find((entity) => entity.key === "books")!);
    expect(books.sort()).toEqual([...tools, "books_export", "books_import"].sort());
  });

  it("lists the paging, sort, search and include parameters after the filters", () => {
    expect(parameters.slice(-5).map(({ name }) => name)).toEqual(["page", "pageSize", "sort", "search", "include"]);
    expect(parameter("include")).toMatchObject({
      style: "form",
      explode: false,
      schema: { type: "array", items: { type: "string", enum: ["author"] } },
    });
  });

  it("documents the records that reads include, and not in what writes return", () => {
    const operations = document.paths as Record<string, any>;
    const rowOf = (operation: any, status = "200") =>
      operation.responses[status].content["application/json"].schema.properties.responseObject;
    const author = rowOf(operations["/api/books/{id}"].get).properties.author;
    expect(author).toMatchObject({
      type: "object",
      nullable: true,
      properties: { name: { type: "string" }, email: { type: "string" } },
      description: "The user that author_id refers to, when include names it. Null when it refers to none.",
    });
    expect(rowOf(operations["/api/books"].get).properties.rows.items.properties.author).toEqual(author);
    expect(rowOf(operations["/api/books/{id}"].get).required).not.toContain("author");
    expect(rowOf(operations["/api/books"].post, "201").properties).not.toHaveProperty("author");
    const [, include] = operations["/api/books/{id}"].get.parameters;
    expect(include).toMatchObject({ name: "include", in: "query", required: false });
    expect(operations["/api/users/{id}"].get.parameters).toHaveLength(1);
  });

  it("says whose id a column holds, and what deleting a record does to the others", () => {
    const operations = document.paths as Record<string, any>;
    const body = operations["/api/books"].post.requestBody.content["application/json"].schema;
    expect(body.properties.author_id.description).toContain("The id of a record in users.");
    const { description, responses } = operations["/api/users/{id}"].delete;
    expect(description).toBe(
      "It can't be deleted while insights refer to it. The posts that belong to it are deleted too. The books that refer to it stay, without it.",
    );
    expect(Object.keys(responses)).toEqual(["200", "400", "404", "409"]);
    const books = operations["/api/books/{id}"].delete;
    expect(books).not.toHaveProperty("description");
    expect(Object.keys(books.responses)).toEqual(["200", "400", "404"]);
  });
});
