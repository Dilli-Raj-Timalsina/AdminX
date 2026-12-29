import { mapTypeToPostgres } from "@/core/table-definition";
import type { IDbColumnType } from "@/entities";
import { DATE_TIME_TYPES, MAX_LENGTHS, NUMBER_TYPES, TEXT_TYPES } from "@/entities/columns";
import { type EntityField, isMultiSelect } from "@/entities/utils";

/** AdminX's column types, by the names Postgres reports for them, without a length or precision. */
const TYPE_NAMES = new Map<string, IDbColumnType>([
  ["boolean", "boolean"],
  ["character", "char"],
  ["character varying", "varchar"],
  ["text", "text"],
  ["smallint", "smallint"],
  ["integer", "integer"],
  ["double precision", "float"],
  ["date", "date"],
  ["timestamp without time zone", "timestamp"],
  ["timestamp with time zone", "timestamptz"],
  ["jsonb", "jsonb"],
  ["uuid", "uuid"],
]);

/** The number types, from the narrowest to the widest. Each holds every value of the ones before it. */
const NUMBERS: readonly IDbColumnType[] = ["smallint", "integer", "float"];

export type LiveType = {
  type: IDbColumnType;
  /** The length or precision in brackets, such as 255 in "character varying(255)". */
  size?: number;
};

/** Reads a type as Postgres reports it. Undefined for one that AdminX doesn't make, such as "numeric(10,2)". */
export const parseType = (reported: string): LiveType | undefined => {
  const [, base = "", size, zone = ""] = /^([a-z ]+?)(?:\((\d+)\))?( with(?:out)? time zone)?$/.exec(reported) ?? [];
  const type = TYPE_NAMES.get(base + zone);
  return type && { type, ...(size !== undefined && { size: Number(size) }) };
};

/** A type for people to read: `VARCHAR(100)`, or as Postgres reports it when AdminX doesn't make it. */
export const describeType = (reported: string): string => {
  const live = parseType(reported);
  if (!live) return reported;
  const name = mapTypeToPostgres(live.type).replace(/\(\d+\)$/, "");
  return live.size === undefined ? name : `${name}(${live.size})`;
};

/**
 * Whether a column of a type holds every value that the definition allows, so that it can stay as it is. `maxLength` is
 * the field's own limit for the length of text.
 */
export const holds = (live: LiveType, wanted: IDbColumnType, maxLength = Number.POSITIVE_INFINITY): boolean => {
  if (TEXT_TYPES.has(live.type) && TEXT_TYPES.has(wanted)) {
    const { size = Number.POSITIVE_INFINITY } = live;
    return size >= Math.min(MAX_LENGTHS[wanted] ?? Number.POSITIVE_INFINITY, maxLength);
  }
  if (NUMBERS.includes(live.type) && NUMBERS.includes(wanted)) {
    return NUMBERS.indexOf(live.type) >= NUMBERS.indexOf(wanted);
  }
  return live.type === wanted;
};

/** Whether Postgres can compare the values of two types. */
export const isComparable = (a: IDbColumnType, b: IDbColumnType): boolean =>
  a === b || [TEXT_TYPES, NUMBER_TYPES].some((types) => types.has(a) && types.has(b));

/**
 * Whether a column of one type can have a foreign key to a column of the other. Postgres compares a float with a whole
 * number, and still refuses a foreign key from the float to it.
 */
export const canReferTo = (type: IDbColumnType, idType: IDbColumnType): boolean =>
  isComparable(type, idType) && (type !== "float" || idType === "float");

/** How a column's values become another type. */
export type Conversion = {
  /**
   * The expression for USING. Without one, Postgres converts the values itself, and every value survives. It fails for
   * the values in `refuse`, because the rows can change after they're checked, and people can run the SQL elsewhere.
   */
  using?: string;
  /** Which values can't become the new type, although Postgres would misread them or say something unhelpful. */
  refuse?: { where: string; because: string };
};

/** An expression that fails when the column has a value, and shows the value. It's NULL when there's none. */
export const failOn = (column: string, type: IDbColumnType): string =>
  `('Not converted: ' || ${column}::TEXT)::${mapTypeToPostgres(type)}`;

/**
 * A value as text, as the API shows it: dates and times the way ISO 8601 writes them, whatever the settings of the
 * connection are, and a JSON string without its quotes.
 */
const toText = (from: IDbColumnType, column: string): string => {
  switch (from) {
    case "timestamptz":
      return `(to_jsonb(${column} AT TIME ZONE 'UTC') #>> '{}') || 'Z'`;
    case "date":
    case "timestamp":
    case "jsonb":
      return `to_jsonb(${column}) #>> '{}'`;
    default:
      return `${column}::TEXT`;
  }
};

/** What the values of a text column become: spaces around them go, and empty text is no value. */
const fromText = (field: EntityField, column: string): Conversion | undefined => {
  const { type } = field.dbConfig;
  const text = `NULLIF(btrim(${column}), '')`;
  switch (type) {
    case "smallint":
    case "integer":
    case "float":
    case "boolean":
    case "uuid":
      return { using: `${text}::${mapTypeToPostgres(type)}` };
    case "date": {
      // Postgres reads 01/02/2025 as January or February, depending on its settings.
      const isClear = `${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;
      return {
        using: `CASE WHEN ${isClear} THEN ${text}::DATE ELSE ${failOn(text, type)} END`,
        refuse: { where: `NOT ${isClear}`, because: "can't be read as a date such as 2025-01-31" },
      };
    }
    case "jsonb":
      // A field that took one option and now takes several keeps the one it had.
      return isMultiSelect(field)
        ? { using: `CASE WHEN ${text} IS NOT NULL THEN jsonb_build_array(${column}) END` }
        : { using: `${text}::JSONB` };
    default:
      return undefined; // A time without a time zone has more than one meaning.
  }
};

/**
 * How the values of a column of the type `from` become what the field wants, or undefined when that would lose
 * something or be a guess. `column` is the column's quoted name.
 */
export const conversion = (from: IDbColumnType, field: EntityField, column: string): Conversion | undefined => {
  const { type } = field.dbConfig;
  if (TEXT_TYPES.has(from) && TEXT_TYPES.has(type)) return {};
  if (NUMBERS.includes(from) && NUMBERS.includes(type)) return {};
  if (TEXT_TYPES.has(from)) return fromText(field, column);
  if (TEXT_TYPES.has(type)) {
    const using = toText(from, column);
    const longest = MAX_LENGTHS[type];
    if (longest === undefined) return { using };
    const because = `would be longer than ${longest} character${longest === 1 ? "" : "s"}`;
    return { using, refuse: { where: `char_length(${using}) > ${longest}`, because } };
  }
  if (type === "jsonb" && isMultiSelect(field)) return undefined;
  if (type === "jsonb") return { using: `to_jsonb(${DATE_TIME_TYPES.has(from) ? toText(from, column) : column})` };
  // Midnight, and times without a time zone, are taken to be in UTC. A time doesn't become a date: that loses the time.
  if (from === "date" && type === "timestamp") return { using: `${column}::TIMESTAMP` };
  if (from === "date" && type === "timestamptz") return { using: `${column}::TIMESTAMP AT TIME ZONE 'UTC'` };
  if (DATE_TIME_TYPES.has(from) && type !== "date" && DATE_TIME_TYPES.has(type)) {
    return { using: `${column} AT TIME ZONE 'UTC'` };
  }
  return undefined;
};
