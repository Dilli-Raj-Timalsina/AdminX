import type { LiveTable } from "@/migrate/live-tables";
import type { FoundColumn, FoundTable } from "../read-tables";

/** A table as `readFoundTables` finds it, from what a migration finds. `columns` has more about some of them. */
export const foundTable = (
  { columns, ...live }: LiveTable,
  {
    columns: details = {},
    ...table
  }: { comment?: string; readable?: boolean; columns?: Record<string, Partial<FoundColumn>> } = {},
): FoundTable => ({
  comment: null,
  readable: true,
  ...live,
  ...table,
  columns: columns.map((column) => ({
    ...column,
    baseType: details[column.name]?.type ?? column.type,
    options: null,
    generated: false,
    default: column.stamped ? "now()" : null,
    comment: null,
    ...details[column.name],
  })),
});

type Column = Partial<FoundColumn> & { type: string };

/** A table that another tool made, with an integer `id` that Postgres counts up. */
export const otherTable = (
  name: string,
  columns: Record<string, Column>,
  { indexes = [], ...table }: Partial<Omit<FoundTable, "name" | "columns">> = {},
): FoundTable => {
  const all: Record<string, Column> = { id: { type: "integer", required: true, filled: true }, ...columns };
  const primary = { name: `${name}_pkey`, columns: ["id"], unique: true, primary: true, constraint: true, plain: true };
  return foundTable(
    {
      name,
      kind: "r",
      columns: Object.entries(all).map(([column, { type }]) => ({
        name: column,
        type,
        required: false,
        filled: false,
        stamped: false,
        default: null,
      })),
      indexes: indexes.some((index) => index.primary) ? indexes : [primary, ...indexes],
      foreignKeys: [],
    },
    { ...(table as object), columns: all },
  );
};
