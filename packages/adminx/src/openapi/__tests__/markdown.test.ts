import { describe, expect, it } from "vitest";

import { tableCell } from "../markdown";

describe("tableCell", () => {
  it.each([
    ["a pipe", "red | green", "red \\| green"],
    ["a line break", "one \n  two", "one two"],
    ["a blank line", "one\r\n\r\ntwo\n", "one two"],
    ["a backslash", "C:\\*.csv", "C:\\\\*.csv"],
    ["a backslash before a pipe", "a\\|b", "a\\\\\\|b"],
    ["a pipe in code", "matches `^(AB|CD)-\\d+$`", "matches `^(AB\\|CD)-\\d+$`"],
    ["backslashes in and out of code", "`\\d` or \\d", "`\\d` or \\\\d"],
    ["a backtick that starts no code", "5` \\ 6 | 7", "5` \\\\ 6 \\| 7"],
  ])("escapes %s", (_name, text, cell) => {
    expect(tableCell(text)).toBe(cell);
  });
});
