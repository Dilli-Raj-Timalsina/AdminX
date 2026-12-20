import { describe, expect, it } from "vitest";

import { quoteIdent } from "../sql";

describe("quoteIdent", () => {
  it("quotes plain identifiers", () => {
    expect(quoteIdent("users")).toBe('"users"');
    expect(quoteIdent("is_active")).toBe('"is_active"');
    expect(quoteIdent("createdBy")).toBe('"createdBy"');
  });

  it.each([
    'name" = $1; DROP TABLE users; --',
    "name) VALUES ($1) --",
    "1=1 OR id",
    "has space",
    "1starts_with_digit",
    "",
    "a".repeat(64),
  ])("rejects %j", (name) => {
    expect(() => quoteIdent(name)).toThrow("Invalid SQL identifier");
  });
});
