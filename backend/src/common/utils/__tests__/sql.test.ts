import { describe, expect, it } from "vitest";

import { escapeLike, quoteIdent } from "../sql";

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

describe("escapeLike", () => {
  it("escapes the LIKE wildcards and the escape character, so text matches literally", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });

  it("leaves other text alone", () => {
    expect(escapeLike("Ada's desk (2)")).toBe("Ada's desk (2)");
  });
});
