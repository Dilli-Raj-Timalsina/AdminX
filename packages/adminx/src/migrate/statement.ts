import { literal } from "@/core/literal";

/** SQL, and the values of its parameters. */
export type Statement = { sql: string; values?: unknown[] };

/** A parameter, or a quoted name or text, which can have something in it that looks like one. */
const PARAMETERS = /"(?:[^"]|"")*"|'(?:[^']|'')*'|\$(\d+)/g;

/** A statement as text on its own, to read or to run elsewhere: its values are written into it. */
export const toSql = ({ sql, values }: Statement): string =>
  values ? sql.replace(PARAMETERS, (found, place) => (place ? literal(values[Number(place) - 1]) : found)) : sql;
