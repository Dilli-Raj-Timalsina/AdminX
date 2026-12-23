import { describe, expect, it } from "vitest";

import { defineEntity } from "../define";
import { brokenRules, describeRules, fieldRules } from "../rules";
import type { FieldDefinition, IDbColumnType } from "../types";

const fieldWith = (type: IDbColumnType, saveOptions: FieldDefinition["saveOptions"]) =>
  defineEntity({ key: "things", fields: [{ key: "value", dbConfig: { type }, saveOptions }] }).fields[1];

const broken = (type: IDbColumnType, saveOptions: FieldDefinition["saveOptions"], value: unknown) =>
  brokenRules(fieldWith(type, saveOptions), value);

describe("brokenRules", () => {
  it("checks numbers, the limits included", () => {
    const rules = { min: 0, max: 5 };
    expect(broken("float", rules, 0)).toEqual([]);
    expect(broken("float", rules, 5)).toEqual([]);
    expect(broken("float", rules, -0.01)).toEqual(["Value must be at least 0"]);
    expect(broken("integer", rules, 6)).toEqual(["Value must be at most 5"]);
  });

  it("counts characters as people do", () => {
    const rules = { minLength: 2, maxLength: 3 };
    expect(broken("varchar", rules, "a")).toEqual(["Value must be at least 2 characters long"]);
    expect(broken("varchar", rules, "abcd")).toEqual(["Value must be at most 3 characters long"]);
    // Each of these is two UTF-16 units.
    expect(broken("varchar", rules, "👍👍👍")).toEqual([]);
    expect(broken("varchar", { maxLength: 1 }, "ab")).toEqual(["Value must be at most 1 character long"]);
  });

  it("checks email addresses", () => {
    for (const email of ["ada@example.com", "a.b+c@mail.example.co.uk"]) {
      expect(broken("varchar", { format: "email" }, email), email).toEqual([]);
    }
    for (const email of ["", "ada", "ada@", "ada@example", "ada @example.com", " ada@example.com", "a@b.co, c@d.co"]) {
      expect(broken("varchar", { format: "email" }, email), email).toEqual([
        "Value must be an email address, such as ada@example.com",
      ]);
    }
  });

  it("checks web addresses, and refuses other kinds of URL", () => {
    for (const url of ["https://example.com", "http://localhost:3000/a?b=c#d", "HTTPS://Example.com/ü"]) {
      expect(broken("text", { format: "url" }, url), url).toEqual([]);
    }
    const others = ["javascript:alert(1)", "data:text/html,x", "ftp://example.com", "//example.com"];
    for (const url of ["", "example.com", "http:example.com", " https://example.com", "https://a\nb.com", ...others]) {
      expect(broken("text", { format: "url" }, url), url).toEqual([
        "Value must be a web address, such as https://example.com",
      ]);
    }
  });

  it("checks patterns, with the definition's own message if it has one", () => {
    const pattern = "^[A-Z]{3}-\\d+$";
    expect(broken("varchar", { pattern }, "ABC-123")).toEqual([]);
    expect(broken("varchar", { pattern }, "abc")).toEqual([`Value must match the pattern ${pattern}`]);
    const patternMessage = "Use a code like ABC-123";
    expect(broken("varchar", { pattern, patternMessage }, "abc")).toEqual([patternMessage]);
    // Unanchored patterns match anywhere, and the u flag reads whole characters.
    expect(broken("varchar", { pattern: "\\d" }, "room 5")).toEqual([]);
    expect(broken("varchar", { pattern: "^.$" }, "👍")).toEqual([]);
  });

  it("returns every rule that's broken", () => {
    expect(broken("varchar", { minLength: 5, pattern: "^[a-z]+$", format: "email" }, "A1")).toHaveLength(3);
  });
});

describe("describeRules", () => {
  it("says each rule in a few words", () => {
    const describe = (type: IDbColumnType, saveOptions: FieldDefinition["saveOptions"]) =>
      describeRules(fieldRules(fieldWith(type, saveOptions)));
    expect(describe("smallint", { min: 1, max: 5 })).toEqual(["at least 1", "at most 5"]);
    expect(describe("varchar", { trim: true, minLength: 1, maxLength: 20, format: "email" })).toEqual([
      "at least 1 character",
      "at most 20 characters",
      "an email address",
    ]);
    expect(describe("varchar", { pattern: "^[A-Z]+$", patternMessage: "Use capitals" })).toEqual([
      "matches ^[A-Z]+$ (Use capitals)",
    ]);
    // Only the rules that are data: not trim or the functions.
    expect(fieldRules(fieldWith("varchar", { trim: true, validate: () => undefined }))).toBeUndefined();
    expect(describeRules()).toEqual([]);
  });
});
