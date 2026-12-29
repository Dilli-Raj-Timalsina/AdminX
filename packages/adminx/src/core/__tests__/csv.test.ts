import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { type Cell, CsvError, csvLine, fromSpreadsheet, parseCsv, toSpreadsheet } from "../csv";

const cellsOf = (text: string) => parseCsv(text).map(({ cells }) => cells);

describe("parseCsv", () => {
  it("reads quoted cells, with separators, quotes and line breaks in them", () => {
    expect(cellsOf('name,notes\r\n"Desk, oak","He said ""hi""\nand left"\r\n')).toEqual([
      ["name", "notes"],
      ["Desk, oak", 'He said "hi"\nand left'],
    ]);
  });

  it("tells an empty cell from empty text", () => {
    expect(cellsOf('a,b,c\n,"",x')).toEqual([
      ["a", "b", "c"],
      [null, "", "x"],
    ]);
  });

  it.each([
    ["Unix", "a,b\n1,2\n3,4\n"],
    ["Windows", "a,b\r\n1,2\r\n3,4\r\n"],
    ["old Mac", "a,b\r1,2\r3,4"],
  ])("takes %s line breaks, with or without one at the end", (_, text) => {
    expect(cellsOf(text)).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it.each([[["a,b", "1,2"]], [{ length: 1e9 }], [undefined]])("refuses what isn't text: %j", (body) => {
    expect(() => parseCsv(body as unknown as string)).toThrow(TypeError);
  });

  it("finds the separator in the first line", () => {
    expect(cellsOf("name;price\nDesk;1,5")[1]).toEqual(["Desk", "1,5"]);
    expect(cellsOf("name\tprice\nDesk\t1,5")[1]).toEqual(["Desk", "1,5"]);
  });

  it("numbers the rows as a spreadsheet does, and leaves out the empty ones", () => {
    const rows = parseCsv('a,b\n"two\nlines",2\n\n,\n5,6\n');
    expect(rows.map(({ row }) => row)).toEqual([1, 2, 5]);
  });

  it("says where a quote is missing", () => {
    const problem = (text: string) => {
      try {
        return parseCsv(text);
      } catch (error) {
        return error instanceof CsvError ? [error.row, error.message] : error;
      }
    };
    expect(problem('a\n1\n"open')).toEqual([3, expect.stringContaining("no closing one")]);
    expect(problem('a\n"12" inch')).toEqual([2, expect.stringContaining("after its closing quote")]);
  });

  it("reads a cell of megabytes", () => {
    const long = 'x""'.repeat(1_000_000);
    expect(cellsOf(`a\n"${long}"`)[1][0]).toHaveLength(2_000_000);
  });

  it("reads back whatever csvLine writes", () => {
    const cell = fc.oneof(fc.constant(null), fc.string({ unit: "binary" }), fc.constantFrom('"', ",", "\r\n", ";", ""));
    // The first line names the columns, so it decides on the separator.
    const lines = fc.array(
      fc.array(cell, { minLength: 2, maxLength: 5 }).filter((cells) => cells.some((c) => c !== null)),
    );
    fc.assert(
      fc.property(lines, (rows: Cell[][]) => {
        const header = ["a", "b", "c", "d", "e"];
        expect(cellsOf([header, ...rows].map(csvLine).join(""))).toEqual([header, ...rows]);
      }),
    );
  });
});

describe("toSpreadsheet", () => {
  it("keeps text from running as a formula", () => {
    for (const text of ['=HYPERLINK("https://evil.example")', "@SUM(A1)", "+cmd|' /C calc'!A0", "-1+cmd", "\t=1"]) {
      expect(toSpreadsheet(text)).toBe(`'${text}`);
    }
  });

  it("leaves other text alone, phone numbers and negative numbers included", () => {
    for (const text of ["Desk", "", "+977 (1) 555-0100", "-42.5", "a=b", "'quoted'", "it's"]) {
      expect(toSpreadsheet(text)).toBe(text);
    }
  });

  it("is undone by fromSpreadsheet, for any text", () => {
    const text = fc.array(fc.constantFrom("'", "=", "+", "-", "@", "\t", "1", "a", " ")).map((parts) => parts.join(""));
    fc.assert(
      fc.property(fc.oneof(text, fc.string()), (original) => {
        expect(fromSpreadsheet(toSpreadsheet(original))).toBe(original);
      }),
    );
  });
});
