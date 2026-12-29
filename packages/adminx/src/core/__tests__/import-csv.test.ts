import { describe, expect, it } from "vitest";

import { CodeEntity, EveryTypeEntity, ProductEntity, SignupEntity } from "@/__tests__/fixtures";
import type { IEntity } from "@/entities";
import { generateCreateSchema } from "../crud-schema";
import { importFailure, readRecords } from "../import-csv";

const read = (entity: IEntity, text: string, options?: { update?: boolean }) =>
  readRecords(entity, generateCreateSchema(entity), text, options);

const problemsIn = async (entity: IEntity, text: string, options?: { update?: boolean }) => {
  const result = await read(entity, text, options);
  if (!("problems" in result)) throw new Error("It was read without a problem");
  return result.problems;
};

const valuesIn = async (entity: IEntity, text: string) => {
  const result = await read(entity, text);
  if ("problems" in result) throw new Error(JSON.stringify(result.problems));
  return result.records.map(({ values }) => values);
};

const REQUIRED = "label,status,rank,price,is_active,happened_at";
const ROW = "Desk,draft,1,9.5,true,2025-01-31T09:30:00Z";
/** The value that a cell becomes in a column of EveryTypeEntity. */
const imported = async (column: string, cell: string) => {
  const [values] = await valuesIn(EveryTypeEntity, `${REQUIRED},${column}\n${ROW},${cell}`);
  return values[column];
};
const problemOf = async (column: string, cell: string) => {
  const problems = await problemsIn(EveryTypeEntity, `${REQUIRED},${column}\n${ROW},${cell}`);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatchObject({ row: 2, column });
  return problems[0].message;
};

describe("readRecords", () => {
  it("turns each cell into its column's type", async () => {
    const [values] = await valuesIn(EveryTypeEntity, `${REQUIRED}\n${ROW}`);
    expect(values).toEqual({
      label: "Desk",
      status: "draft",
      rank: 1,
      price: 9.5,
      is_active: true,
      happened_at: "2025-01-31T09:30:00Z",
    });
    expect(await imported("quantity", " 12 ")).toBe(12);
    expect(await imported("due_on", "2025-01-31")).toBe("2025-01-31");
    expect(await imported("owner_id", "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b")).toBe(
      "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b",
    );
    // JSON columns get JSON text, as from the API.
    expect(await imported("details", '"{""a"": [1]}"')).toBe('{"a":[1]}');
    expect(await imported("tags", '"[""new""]"')).toBe('["new"]');
    expect(await imported("tags", '"new, sale"')).toBe('["new","sale"]');
  });

  it("reads times as Postgres and other tools write them", async () => {
    expect(await imported("starts_at", "2025-01-31 09:30:00")).toBe("2025-01-31T09:30:00");
    expect(await imported("starts_at", "2025-01-31 09:30:00.123456+00")).toBe("2025-01-31T09:30:00.123456+00:00");
    expect(await problemOf("starts_at", "31/01/2025 09:30")).toContain("Use ISO 8601");
  });

  it("reads yes and no in the words that spreadsheets and people use", async () => {
    for (const [text, value] of [
      ["TRUE", true],
      ["Yes", true],
      ["1", true],
      ["FALSE", false],
      ["no", false],
      ["0", false],
    ]) {
      const [values] = await valuesIn(EveryTypeEntity, `${REQUIRED}\n${ROW.replace("true", String(text))}`);
      expect(values.is_active).toBe(value);
    }
  });

  it("takes an empty cell for no value, and for empty text where there has to be one", async () => {
    expect(await imported("notes", "")).toBeNull();
    expect(await imported("notes", '""')).toBe("");
    expect(await imported("quantity", "")).toBeNull();
    // A line can end before the last columns.
    const [short] = await valuesIn(EveryTypeEntity, `${REQUIRED},notes,quantity\n${ROW}`);
    expect(short).toMatchObject({ notes: null, quantity: null });
    const [product] = await valuesIn(ProductEntity, "name,sku,warehouse,status,stock,is_active\nDesk,,A,draft,3,true");
    expect(product.sku).toBe("");
  });

  it("takes the apostrophe away that keeps an export's text from running as a formula", async () => {
    expect(await imported("notes", "'=1+1")).toBe("=1+1");
    expect(await imported("notes", "'tis")).toBe("'tis");
  });

  it("finds columns by their names, keys and labels, and skips the ones that the database sets", async () => {
    const header = "LABEL,Status,Rank,Price,isActive,Happened at,created_at,Updated at";
    const [values] = await valuesIn(EveryTypeEntity, `${header}\n${ROW},2020-01-01,whenever`);
    expect(Object.keys(values).sort()).toEqual(["happened_at", "is_active", "label", "price", "rank", "status"]);
  });

  it("applies the rules, transforms included, and names the row and column of everything that breaks one", async () => {
    expect(await valuesIn(SignupEntity, "name,email,seats\n  Ada  ,ada@example.com,2")).toEqual([
      { name: "Ada", email: "ada@example.com", seats: 2 },
    ]);
    const problems = await problemsIn(SignupEntity, "name,email,seats\nAda,ada@example.com,2\nB,nobody,many");
    expect(problems.map(({ row, column }) => [row, column])).toEqual([
      [3, "seats"],
      [3, "name"],
      [3, "email"],
    ]);
    expect(problems[0].message).toBe("Expected a number, such as 1234.5");
  });

  it("says what each unreadable cell should be", async () => {
    expect(await problemOf("quantity", "many")).toBe("Expected a number, such as 1234.5");
    expect(await problemOf("quantity", "1.5")).toContain("int");
    expect(await problemOf("details", "{a:1}")).toContain("Expected JSON");
    expect(await problemOf("due_on", "31/01/2025")).toContain("YYYY-MM-DD");
    expect(await problemOf("tags", "old")).toContain("new");
  });

  it("explains what's wrong with the first row once, before it looks at the others", async () => {
    expect(await problemsIn(SignupEntity, "name,emial,name\nx,y,z")).toEqual([
      { row: 1, message: 'There\'s no column "emial". Did you mean "email"?' },
      { row: 1, column: "name", message: "This column is in the file twice" },
      { message: 'The file has no column "email", and every record needs a value for it' },
      { message: 'The file has no column "seats", and every record needs a value for it' },
    ]);
    const [unknown] = await problemsIn(CodeEntity, "id,meaning,colour_of_the_box\n1,a,b");
    expect(unknown.message).toBe('There\'s no column "colour_of_the_box". The columns are id, meaning.');
  });

  it("refuses files without rows, and values without a column", async () => {
    expect(await problemsIn(CodeEntity, "")).toEqual([{ message: "The file is empty" }]);
    expect(await problemsIn(CodeEntity, "id,meaning\n")).toEqual([
      { message: "The file has no rows below the names of its columns" },
    ]);
    expect(await problemsIn(CodeEntity, "id,meaning,\na,Alpha,\nb,Beta,more,")).toEqual([
      { row: 3, message: "The value in column 3 has no column name in row 1" },
    ]);
    expect(await problemsIn(CodeEntity, 'id,meaning\na,"Alpha')).toEqual([
      { row: 2, message: expect.stringContaining("no closing one") },
    ]);
  });

  it("needs an id that clients choose, and doesn't take one twice", async () => {
    expect(await problemsIn(CodeEntity, "meaning\nAlpha")).toEqual([{ message: expect.stringContaining('"id"') }]);
    expect(await problemsIn(CodeEntity, "id,meaning\na,Alpha\n,Beta\na,Gamma")).toEqual([
      { row: 3, column: "id", message: "Required" },
      { row: 4, column: "id", message: "Row 2 has this id too" },
    ]);
  });

  it("needs the ids to update records, so that a file without them doesn't create everything again", async () => {
    const file = "name,email,seats\nAda,ada@example.com,2";
    expect(await problemsIn(SignupEntity, file, { update: true })).toEqual([
      { message: "To update records, the file needs their id column" },
    ]);
  });
});

describe("importFailure", () => {
  it("lists the problems with their places, and doesn't let a long list fill the response", () => {
    const problems = Array.from({ length: 1_500 }, (_, index) => ({ row: index + 2, column: "seats", message: "No" }));
    const { message, responseObject, statusCode } = importFailure(problems);
    expect(statusCode).toBe(400);
    expect(message).toMatch(/^Nothing was imported\. Row 2, seats: No; Row 3, seats: No; .*; and 1,495 more problems$/);
    expect(responseObject.errors).toHaveLength(100);
    expect(responseObject.errors[0]).toEqual({ in: "body", path: [2, "seats"], message: "No" });
    expect(importFailure([{ message: "The file is empty" }])).toMatchObject({
      message: "Nothing was imported. The file is empty",
      responseObject: { errors: [{ in: "body", path: [], message: "The file is empty" }] },
    });
  });
});
