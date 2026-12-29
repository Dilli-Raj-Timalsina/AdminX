import { z } from "zod";

import { DATE_TIME_TYPES, INTEGER_RANGES, MAX_LENGTHS, NUMBER_TYPES, TEXT_TYPES } from "./columns";
import { brokenRules } from "./rules";
import type { IDbColumnType, IEntityField } from "./types";
import { hasNul, isMultiSelect, withArticle } from "./utils";

type Field = IEntityField<IDbColumnType>;

const isIsoDate = (text: string): boolean => z.iso.date().safeParse(text).success;

/** Whether text is a date and time in ISO 8601, with or without seconds and an offset, or a date alone (midnight). */
export const isIsoDateTime = (text: string): boolean =>
  isIsoDate(text) ||
  z.iso.datetime({ local: true, offset: true }).safeParse(text).success ||
  // Without it, Zod takes minutes without seconds only when there's no offset: 09:30, but not 09:30Z.
  z.iso.datetime({ local: true, offset: true, precision: -1 }).safeParse(text).success;

const HAS_OFFSET = /T[\d:.]*(?:Z|[+-]\d{2}:?\d{2})$/;
/** What other tools take as the current time, such as now() and CURRENT_TIMESTAMP. */
const CLOCK = /^(?:now|today|current_?(?:date|time|timestamp)|(?:local|sys|sysdate)_?(?:time|timestamp)?)(?:\(.*\))?$/i;

/** A value for a message, cut short when it's long. */
const shown = (value: unknown): string => {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
};

const NOT_JSON = Symbol("not JSON");
const toJson = (value: unknown): unknown => {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? NOT_JSON : JSON.parse(text);
  } catch {
    return NOT_JSON;
  }
};

/** Why the column can't hold a value, or undefined when it can. */
const misfit = (field: Field, value: unknown): string | undefined => {
  const { type } = field.dbConfig;
  const { required, selectOptions = [] } = field.inputOptions;
  const options = selectOptions.map((option) => option.value);
  const choices = options.map((option) => JSON.stringify(option)).join(", ");
  const column = withArticle(type);

  if (type === "boolean") {
    return typeof value === "boolean" ? undefined : `must be true or false in ${column} column, not ${shown(value)}`;
  }
  if (NUMBER_TYPES.has(type)) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `must be a number in ${column} column, not ${shown(value)}`;
    }
    const range = INTEGER_RANGES[type];
    if (!range) return undefined;
    if (!Number.isInteger(value)) return `must be a whole number in ${column} column, not ${value}`;
    const [lowest, highest] = range;
    return value < lowest || value > highest
      ? `${value} doesn't fit in ${column} column, which holds ${lowest} to ${highest}`
      : undefined;
  }
  if (type === "jsonb") {
    const json = toJson(value);
    if (json === NOT_JSON) return "must be a value that JSON can hold";
    if (hasNul(json)) return "can't contain a NUL character (U+0000)";
    if (!isMultiSelect(field)) return undefined;
    if (!Array.isArray(json)) return `must be a list of options, such as [${JSON.stringify(options[0] ?? "")}]`;
    const other = json.find((item) => !options.includes(item));
    if (other !== undefined) return `${shown(other)} isn't one of the options, which are ${choices}`;
    if (new Set(json).size < json.length) return "has an option more than once";
    return required && !json.length ? "can't be empty, because the field is required" : undefined;
  }

  if (typeof value !== "string") return `must be text in ${column} column, not ${shown(value)}`;
  if (value.includes("\0")) return "can't contain a NUL character (U+0000)";
  if (TEXT_TYPES.has(type)) {
    if (options.length && !options.includes(value)) {
      return `${shown(value)} isn't one of the options, which are ${choices}`;
    }
    if (required && !value) return "can't be empty, because the field is required";
    const longest = MAX_LENGTHS[type];
    return longest !== undefined && value.length > longest
      ? `${shown(value)} doesn't fit in ${column} column, which holds ${longest} character${longest === 1 ? "" : "s"}`
      : undefined;
  }
  if (type === "uuid") return z.guid().safeParse(value).success ? undefined : `${shown(value)} isn't a uuid`;
  if (DATE_TIME_TYPES.has(type) && CLOCK.test(value)) {
    return 'is one value for every record. For the current time, set autoTimestamp to "create" instead.';
  }
  if (type === "date") return isIsoDate(value) ? undefined : "must be a date like 2025-01-31";
  if (!isIsoDateTime(value)) return "must be a date and time like 2025-01-31T09:30:00";
  // Without one, it would be another time for each connection's time zone.
  return type === "timestamptz" && !HAS_OFFSET.test(value)
    ? "needs a time with an offset, such as 2025-01-31T09:30:00Z or 2025-01-31T09:30:00+05:45"
    : undefined;
};

/** Why a new record can't have the field's default, or undefined when it can, or when the field has none. */
export const defaultProblem = (field: Field): string | undefined => {
  const { default: value, autoTimestamp, references, unique } = field.dbConfig;
  if (value === undefined) return undefined;
  if (field.key === "id") return "the id is different in each record, so it can't have a default";
  if (autoTimestamp) return "does nothing with autoTimestamp, which fills the column with the current time";
  if (references !== undefined) return "doesn't work with references. Leave it out, and send the id on create.";
  if (unique) return "would be the same in more than one record, which unique refuses. Leave one of them out.";
  if (value === null) return "can't be null. Leave it out: a nullable column is empty when nobody gives it a value.";
  const problem = misfit(field, value);
  if (problem) return problem;
  const broken = brokenRules(field, value);
  try {
    const refused = broken.length ? undefined : field.saveOptions?.validate?.(value)?.error;
    if (refused) broken.push(refused);
  } catch {
    broken.push("Invalid value");
  }
  return broken.length ? `${shown(value)} breaks the field's own rules: ${broken.join("; ")}` : undefined;
};
