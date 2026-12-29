import { describe, expect, it } from "vitest";

import type { IDbColumnType } from "@/entities";
import { isSameDefault, readDefault } from "../defaults";

describe("readDefault", () => {
  it.each<[string | null, IDbColumnType, unknown]>([
    ["'todo'::character varying", "varchar", "todo"],
    ["'it''s ::text'::text", "text", "it's ::text"],
    ["''::character varying", "varchar", ""],
    ["'a'::bpchar", "char", "a"],
    [`'new'::public."Order status"`, "varchar", "new"],
    ["0", "integer", 0],
    ["'-5'::integer", "smallint", -5],
    ["(-5)", "integer", -5],
    ["0.5", "float", 0.5],
    ["'1e+21'::double precision", "float", 1e21],
    ["12.50", "float", 12.5],
    ["true", "boolean", true],
    ["false", "boolean", false],
    [`'{"a": [1]}'::jsonb`, "jsonb", { a: [1] }],
    [`'"x"'::jsonb`, "jsonb", "x"],
    ["'2025-01-31'::date", "date", "2025-01-31"],
    ["'2025-01-31 09:30:00'::timestamp without time zone", "timestamp", "2025-01-31T09:30:00"],
    ["'2025-01-31 09:30:00+00'::timestamp with time zone", "timestamptz", "2025-01-31T09:30:00+00:00"],
    ["'2025-01-31 09:30:00+05:45'::timestamp with time zone", "timestamptz", "2025-01-31T09:30:00+05:45"],
  ])("reads %s in a %s column", (sql, type, value) => {
    expect(readDefault(sql, type)).toEqual(value);
  });

  it.each<[string | null, IDbColumnType]>([
    [null, "varchar"],
    ["NULL::character varying", "varchar"],
    ["now()", "timestamptz"],
    ["gen_random_uuid()", "uuid"],
    ["nextval('things_id_seq'::regclass)", "integer"],
    ["('a'::text || 'b'::text)", "text"],
    ["'infinity'::timestamp with time zone", "timestamptz"],
    ["'x'::text", "integer"],
    ["ARRAY['a'::text]", "jsonb"],
  ])("finds no fixed value in %s for a %s column", (sql, type) => {
    expect(readDefault(sql, type)).toBeUndefined();
  });
});

describe("isSameDefault", () => {
  it("compares what the column would hold, however it's written", () => {
    expect(isSameDefault("timestamptz", "2025-01-31T09:30:00+05:45", "2025-01-31T03:45Z")).toBe(true);
    expect(isSameDefault("timestamp", "2025-01-31T09:30:00", "2025-01-31T09:30Z")).toBe(true);
    expect(isSameDefault("timestamp", "2025-01-31T00:00:00", "2025-01-31")).toBe(true);
    expect(isSameDefault("jsonb", { a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true);
    expect(isSameDefault("uuid", "ABCDEF00-0000-4000-8000-000000000000", "abcdef00-0000-4000-8000-000000000000")).toBe(
      true,
    );
    expect(isSameDefault("varchar", "a", "A")).toBe(false);
    expect(isSameDefault("jsonb", [1, 2], [2, 1])).toBe(false);
    expect(isSameDefault("timestamptz", "2025-01-31T09:30:00Z", "2025-01-31T09:30:00+01:00")).toBe(false);
  });
});
