import { types } from "pg";
import { describe, expect, it } from "vitest";

import "@/common/utils/db";

describe("database type parsers", () => {
  it("reads a DATE as its YYYY-MM-DD text, not as a Date at the server's midnight", () => {
    expect(types.getTypeParser(types.builtins.DATE)("2024-02-29")).toBe("2024-02-29");
  });
});
