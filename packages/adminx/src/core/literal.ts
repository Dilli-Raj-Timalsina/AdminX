import { escapeLiteral } from "pg";

/**
 * A value as SQL text, for the statements that take no parameters, such as a column's DEFAULT, and for SQL that people
 * read or run elsewhere. Values from requests never go through this: they're always parameters.
 */
export const literal = (value: unknown): string => {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return escapeLiteral(value.toISOString()).trim();
  return escapeLiteral(typeof value === "object" ? JSON.stringify(value) : String(value)).trim();
};
