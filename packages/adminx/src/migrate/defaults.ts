import { isDeepStrictEqual } from "node:util";

import type { IDbColumnType } from "@/entities";
import { DATE_TIME_TYPES, NUMBER_TYPES, TEXT_TYPES } from "@/entities/columns";

// A default as Postgres writes it, such as 'todo'::character varying, compared with the one in a definition.

/** Text or a number, with any casts after it: `'2025-01-31'::date`, `'-5'::integer`, `(-5)`, `0.5`. */
const CONSTANT = /^(?:'((?:[^']|'')*)'|\(?(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\)?|(true|false))(?:::[\w\s".()]+)*$/is;

/** Whether a default is the same value for every row, whatever the column's type. */
export const isConstant = (sql: string | null | undefined): boolean => CONSTANT.test(sql ?? "");

/** `2025-01-31 09:30:00+00`, as Postgres writes a time, in ISO 8601. */
const toIso = (text: string) => text.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");

/**
 * The value of a default that's the same for every row, as a definition of a column of this type has it. Undefined for
 * one that Postgres works out for each row, such as `gen_random_uuid()`, and for one that the type can't hold.
 */
export const readDefault = (sql: string | null | undefined, type: IDbColumnType): unknown => {
  const [, quoted, number, flag] = CONSTANT.exec(sql ?? "") ?? [];
  const text = quoted?.replaceAll("''", "'") ?? number ?? flag;
  if (text === undefined) return undefined;
  if (type === "boolean") return /^t(?:rue)?$/i.test(text) ? true : /^f(?:alse)?$/i.test(text) ? false : undefined;
  if (NUMBER_TYPES.has(type)) return text.trim() && Number.isFinite(Number(text)) ? Number(text) : undefined;
  if (type === "jsonb") {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  if (quoted === undefined) return undefined;
  if (TEXT_TYPES.has(type) || type === "uuid") return text;
  // "infinity" is a date to Postgres, and not to anybody else.
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return undefined;
  return type === "date" ? text.slice(0, 10) : toIso(text);
};

/** A time as a number, without the offset that a TIMESTAMP doesn't keep. */
const timeOf = (type: IDbColumnType, text: string): number => {
  const [day, time = "00:00"] = text.split("T");
  const clock = type === "timestamptz" ? time : `${time.replace(/(?:Z|[+-]\d{2}:?\d{2})$/, "")}Z`;
  return Date.parse(`${day}T${clock}`);
};

/** Whether two defaults put the same value in a column of this type. */
export const isSameDefault = (type: IDbColumnType, a: unknown, b: unknown): boolean => {
  if (typeof a === "string" && typeof b === "string") {
    if (type === "uuid") return a.toLowerCase() === b.toLowerCase();
    if (DATE_TIME_TYPES.has(type) && type !== "date") return timeOf(type, a) === timeOf(type, b);
  }
  return isDeepStrictEqual(a, b);
};
