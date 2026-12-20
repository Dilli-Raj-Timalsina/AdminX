import { describe, expect, it } from "vitest";

import { BookEntity, exampleEntities } from "@/__tests__/example-entities";
import { generateReference } from "../reference";

describe("generateReference", () => {
  const reference = generateReference(exampleEntities, { title: "Shop API" });
  const books = reference.slice(reference.indexOf("## Books"));

  it("lists every entity with its endpoints, the aggregate one included", () => {
    expect(reference.startsWith("# Shop API\n")).toBe(true);
    expect(reference).toContain("- [Books](#books): `/api/books`");
    expect(books).toContain("| GET | `/api/books/aggregate` | Count books and total their columns, by group |");
    expect(books).toContain("| DELETE | `/api/books/:id` | Delete a book |");
  });

  it("gives each field's filter operators, and explains them", () => {
    expect(books).toContain("| `price` | float | Yes | eq, ne, gt, gte, lt, lte, in |");
    expect(books).toContain("| `formats` | jsonb | Yes | has |");
    expect(books).toContain("`column[operator]=value` compares with one of the operators in the Filters column");
  });

  it("explains aggregating with the entity's own columns", () => {
    expect(books).toContain("### Aggregating");
    expect(books).toContain("`sum` and `avg` take number columns separated by commas: `price`, `pages`.");
    expect(books).toContain("such as `published_on:month`");
    expect(books).toContain("`{ groups: [{ group, count, sum, avg, min, max }], hasMore }`");
  });

  it("names the MCP tools, or leaves them out when MCP is off", () => {
    expect(books).toContain("`books_list`, `books_aggregate`, `books_get`");
    expect(generateReference([BookEntity], { mcpPath: null })).not.toContain("books_list");
  });

  it("uses the API path it's given", () => {
    expect(generateReference([BookEntity], { apiPath: "/rest" })).toContain("| GET | `/rest/books/aggregate` |");
  });
});
