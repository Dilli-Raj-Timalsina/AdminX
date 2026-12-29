import { describe, expect, it } from "vitest";

import { type EntityDefinition, type IDbColumnType, resolveEntity } from "@/entities";
import { conversion, describeType, holds, parseType } from "../column-types";
import { REPORTED } from "./live";

const TYPES = Object.keys(REPORTED) as IDbColumnType[];

const fieldOf = (type: IDbColumnType, inputOptions?: EntityDefinition["fields"][number]["inputOptions"]) =>
  resolveEntity({ key: "things", fields: [{ key: "x", dbConfig: { type }, inputOptions }] }).fields[1];

describe("parseType", () => {
  it.each(TYPES)("reads what Postgres calls a %s column", (type) => {
    expect(parseType(REPORTED[type])?.type).toBe(type);
  });

  it("reads lengths and precisions", () => {
    expect(parseType("character varying(100)")).toEqual({ type: "varchar", size: 100 });
    expect(parseType("character varying")).toEqual({ type: "varchar" });
    expect(parseType("timestamp(3) without time zone")).toEqual({ type: "timestamp", size: 3 });
  });

  it.each([
    "bigint",
    "numeric(10,2)",
    "real",
    "citext",
    "text[]",
    "json",
    "time with time zone",
    "constructor",
    '"char"',
    "app.mood",
  ])("doesn't take %s for one of AdminX's types", (type) => {
    expect(parseType(type)).toBeUndefined();
    expect(describeType(type)).toBe(type);
  });

  it("describes AdminX's own types as it writes them", () => {
    expect(describeType("character varying(100)")).toBe("VARCHAR(100)");
    expect(describeType("character varying")).toBe("VARCHAR");
    expect(describeType("double precision")).toBe("DOUBLE PRECISION");
    expect(describeType("timestamp(3) with time zone")).toBe("TIMESTAMPTZ(3)");
  });
});

describe("holds", () => {
  const live = (reported: string) => {
    const type = parseType(reported);
    if (!type) throw new Error(`${reported} isn't one of AdminX's types`);
    return type;
  };

  it.each(TYPES)("says that a %s column holds its own values", (type) => {
    expect(holds(live(REPORTED[type]), type)).toBe(true);
  });

  it("takes a field's own limit into account, so a shorter column can be enough", () => {
    expect(holds(live("character varying(80)"), "varchar")).toBe(false);
    expect(holds(live("character varying(80)"), "varchar", 80)).toBe(true);
    expect(holds(live("character varying(80)"), "varchar", 81)).toBe(false);
    expect(holds(live("character varying(500)"), "text", 500)).toBe(true);
  });

  it("says which other columns hold every value the definition allows", () => {
    const others = TYPES.flatMap((from) =>
      TYPES.filter((to) => from !== to && holds(live(REPORTED[from]), to)).map((to) => `${to} in ${from}`),
    );
    expect(others).toEqual([
      "char in varchar",
      "char in text",
      "varchar in text",
      "smallint in integer",
      "smallint in float",
      "integer in float",
    ]);
  });

  it("looks at the length of text columns", () => {
    expect(holds(live("character varying(100)"), "varchar")).toBe(false);
    expect(holds(live("character varying(300)"), "varchar")).toBe(true);
    expect(holds(live("character varying(300)"), "text")).toBe(false);
    expect(holds(live("character varying"), "text")).toBe(true);
  });
});

describe("conversion", () => {
  it("lets Postgres widen text and numbers by itself", () => {
    expect(conversion("varchar", fieldOf("text"), '"x"')).toEqual({});
    expect(conversion("smallint", fieldOf("integer"), '"x"')).toEqual({});
    expect(conversion("integer", fieldOf("float"), '"x"')).toEqual({});
  });

  it("refuses what would lose or guess something", () => {
    const refused = TYPES.flatMap((from) =>
      TYPES.filter((to) => from !== to && !conversion(from, fieldOf(to), '"x"')).map((to) => `${from} to ${to}`),
    );
    expect(refused).toEqual([
      ...["smallint", "integer", "float", "date", "timestamp", "timestamptz", "uuid"].map((to) => `boolean to ${to}`),
      ...["char", "varchar", "text"].flatMap((from) => [`${from} to timestamp`, `${from} to timestamptz`]),
      ...["smallint", "integer", "float"].flatMap((from) =>
        ["boolean", "date", "timestamp", "timestamptz", "uuid"].map((to) => `${from} to ${to}`),
      ),
      ...["boolean", "smallint", "integer", "float", "uuid"].map((to) => `date to ${to}`),
      // The time of day.
      ...["timestamp", "timestamptz"].flatMap((from) =>
        ["boolean", "smallint", "integer", "float", "date", "uuid"].map((to) => `${from} to ${to}`),
      ),
      ...["boolean", "smallint", "integer", "float", "date", "timestamp", "timestamptz", "uuid"].map(
        (to) => `jsonb to ${to}`,
      ),
      ...["boolean", "smallint", "integer", "float", "date", "timestamp", "timestamptz"].map((to) => `uuid to ${to}`),
    ]);
  });

  it("turns one option into a list of options, and other text into JSON only when it is JSON", () => {
    const selectOptions = [{ label: "A", value: "a" }];
    expect(conversion("varchar", fieldOf("jsonb", { selectOptions }), '"x"')?.using).toBe(
      `CASE WHEN NULLIF(btrim("x"), '') IS NOT NULL THEN jsonb_build_array("x") END`,
    );
    expect(conversion("integer", fieldOf("jsonb", { selectOptions }), '"x"')).toBeUndefined();
    expect(conversion("varchar", fieldOf("jsonb"), '"x"')?.using).toBe(`NULLIF(btrim("x"), '')::JSONB`);
  });

  it("fails for a date that it would have to guess, wherever the SQL runs", () => {
    const text = `NULLIF(btrim("x"), '')`;
    const isClear = `${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;
    expect(conversion("varchar", fieldOf("date"), '"x"')).toEqual({
      using: `CASE WHEN ${isClear} THEN ${text}::DATE ELSE ('Not converted: ' || ${text}::TEXT)::DATE END`,
      refuse: { where: `NOT ${isClear}`, because: "can't be read as a date such as 2025-01-31" },
    });
  });

  it("writes times in UTC, whatever the connection's time zone is", () => {
    const inUtc = `(to_jsonb("x" AT TIME ZONE 'UTC') #>> '{}') || 'Z'`;
    expect(conversion("timestamptz", fieldOf("text"), '"x"')?.using).toBe(inUtc);
    expect(conversion("timestamptz", fieldOf("jsonb"), '"x"')?.using).toBe(`to_jsonb(${inUtc})`);
    expect(conversion("timestamp", fieldOf("timestamptz"), '"x"')?.using).toBe(`"x" AT TIME ZONE 'UTC'`);
  });

  it("never cuts text short", () => {
    expect(conversion("jsonb", fieldOf("varchar"), '"x"')?.refuse).toEqual({
      where: `char_length(to_jsonb("x") #>> '{}') > 255`,
      because: "would be longer than 255 characters",
    });
    expect(conversion("integer", fieldOf("char"), '"x"')?.refuse?.because).toBe("would be longer than 1 character");
    expect(conversion("jsonb", fieldOf("text"), '"x"')?.refuse).toBeUndefined();
  });
});
