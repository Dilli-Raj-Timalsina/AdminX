import { describe, expect, it } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { SignupEntity } from "@/__tests__/fixtures";
import { generateReference } from "../reference";

describe("generateReference", () => {
  const reference = generateReference(exampleEntities, { title: "Shop API" });
  const books = reference.slice(reference.indexOf("## Books"));

  it("lists every entity with its endpoints, the aggregate one included", () => {
    expect(reference.startsWith("# Shop API\n")).toBe(true);
    expect(reference).toContain("- [Books](#books): `/api/books`");
    expect(books).toContain("| GET | `/api/books/aggregate` | Count books and total their columns, by group |");
    expect(books).toContain("| GET | `/api/books/export` | Export books as CSV,");
    expect(books).toContain("| POST | `/api/books/import` | Import books from a CSV file, all of them or none |");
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

  it("says each field's rules, and follows them in the examples", () => {
    const signups = generateReference([SignupEntity]);
    expect(signups).toContain("| `seats` | smallint | Yes | eq, ne, gt, gte, lt, lte, in | At least 2, at most 8 |");
    expect(signups).toContain("| Matches `^(AB\\|CD)-\\d+$` (Use a code like AB-12) |");
    expect(signups).toContain('"email":"ada@example.com","website":"https://example.com","seats":2');
  });

  it("explains what a column refers to, and how to read, sort by and search in those records", () => {
    expect(books).toContain(
      "The id of a user, from [Users](#users). `include=author` reads the record. Emptied when that record is deleted.",
    );
    expect(books).toContain("puts each into the rows that refer to it: `author`.");
    expect(books).toMatch(/Sortable: .*`author`\. Records sort by their names\./);
    expect(books).toMatch(/finds text, ignoring case, in .*`author`\. Records are searched by their names\./);
    expect(reference).toContain("About deleting a user: It can't be deleted while insights refer to it.");
    const signups = generateReference([SignupEntity]);
    expect(signups).not.toMatch(/include|record that others/);
  });

  it("names the MCP tools, or leaves them out when MCP is off", () => {
    expect(books).toContain("`books_list`, `books_aggregate`, `books_get`");
    expect(generateReference(exampleEntities, { mcpPath: null })).not.toContain("books_list");
  });

  it("uses the API path it's given", () => {
    expect(generateReference(exampleEntities, { apiPath: "/rest" })).toContain("| GET | `/rest/books/aggregate` |");
  });
});
