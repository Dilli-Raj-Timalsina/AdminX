import type { FieldDefinition, IDbColumnType } from "@/entities";
import { MAX_LENGTHS } from "@/entities/columns";
import { toLabel } from "@/entities/resolve";
import type { FoundColumn } from "./read-tables";

/** What a column's type makes of its field. */
export type FieldType = {
  type: IDbColumnType;
  inputOptions?: FieldDefinition["inputOptions"];
  saveOptions?: FieldDefinition["saveOptions"];
};

/** The types that become another one of AdminX's, which takes the same values. */
const SIMILAR_TYPES = new Map<string, IDbColumnType>([
  ["bigint", "float"],
  ["numeric", "float"],
  ["real", "float"],
  ["double precision", "float"],
  ["smallint", "smallint"],
  ["integer", "integer"],
  ["boolean", "boolean"],
  ["text", "text"],
  ["citext", "text"],
  ["date", "date"],
  ["timestamp without time zone", "timestamp"],
  ["timestamp with time zone", "timestamptz"],
  ["json", "jsonb"],
  ["jsonb", "jsonb"],
  ["uuid", "uuid"],
]);

/** Text of at most `length` characters. AdminX makes varchar columns for 255, so a field says when it's fewer. */
const textOf = (length: number | undefined): FieldType => {
  const longest = MAX_LENGTHS.varchar as number;
  if (length === undefined) return { type: "text" };
  if (length === longest) return { type: "varchar" };
  return { type: length < longest ? "varchar" : "text", saveOptions: { maxLength: length } };
};

/** An option in words. One that isn't written like a name, such as "24/7", stays as it is. */
const labelOf = (option: string) => (/^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/i.test(option) ? toLabel(option) : option);

/** The field's type and what comes with it, or undefined for a type that AdminX has nothing like. */
export const fieldTypeOf = ({ baseType, options }: FoundColumn): FieldType | undefined => {
  if (options) {
    // An empty text can be an option of an enum, and not one of a select: that's how it shows that nothing is chosen.
    const selectOptions = options.filter(Boolean).map((value) => ({ label: labelOf(value), value }));
    return { type: "varchar", ...(selectOptions.length && { inputOptions: { selectOptions } }) };
  }
  // "character varying(50)", "timestamp(3) without time zone", or "extensions.citext" for one in another schema.
  const [, name, size, rest = ""] =
    /^(?:\w+\.)?([a-z ]+?)(?:\((\d+)(?:,-?\d+)?\))?( with(?:out)? time zone)?$/.exec(baseType) ?? [];
  if (name === undefined) return undefined;
  const length = size === undefined ? undefined : Number(size);
  if (name === "character varying") return textOf(length);
  if (name === "character") return length === 1 ? { type: "char" } : textOf(length);
  const type = SIMILAR_TYPES.get(name + rest);
  return type && { type };
};
