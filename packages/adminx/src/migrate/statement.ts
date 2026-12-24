import { escapeLiteral } from "pg";

/** SQL, and the values of its parameters. */
export type Statement = { sql: string; values?: unknown[] };

const literal = (value: unknown): string => {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return escapeLiteral(value.toISOString()).trim();
  return escapeLiteral(typeof value === "object" ? JSON.stringify(value) : String(value)).trim();
};

/** A parameter, or a quoted name or text, which can have something in it that looks like one. */
const PARAMETERS = /"(?:[^"]|"")*"|'(?:[^']|'')*'|\$(\d+)/g;

/** A statement as text on its own, to read or to run elsewhere: its values are written into it. */
export const toSql = ({ sql, values }: Statement): string =>
  values ? sql.replace(PARAMETERS, (found, place) => (place ? literal(values[Number(place) - 1]) : found)) : sql;
