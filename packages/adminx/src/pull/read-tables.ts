import type { Database } from "@/core/database";
import { type LiveColumn, type LiveTable, readLiveTables } from "@/migrate/live-tables";

/** A column, with what a definition can say about it and a migration doesn't need to know. */
export type FoundColumn = LiveColumn & {
  /** The type as Postgres writes it, or for a domain, the type that it's based on. */
  baseType: string;
  /** The values of an enum type, in its order. */
  options: string[] | null;
  /** Whether Postgres always generates the value, and refuses one from anybody else. */
  generated: boolean;
  comment: string | null;
};

/** A table that's there already, as AdminX or another tool made it. */
export type FoundTable = Omit<LiveTable, "columns"> & {
  comment: string | null;
  /** Whether the user that AdminX connects as may read it. */
  readable: boolean;
  columns: FoundColumn[];
};

export type FoundTables = {
  /** The schema that AdminX uses: the first one that exists in the connection's search_path. */
  schema: string | null;
  tables: FoundTable[];
};

type Details = Pick<FoundTable, "name" | "comment" | "readable"> & {
  columns: Array<Omit<FoundColumn, Exclude<keyof LiveColumn, "name">>>;
};

/** The schema's own tables: not a partition of another one, and not one that belongs to an extension. */
const DETAILS = `
SELECT c.relname AS name, obj_description(c.oid, 'pg_class') AS comment,
  has_table_privilege(c.oid, 'SELECT') AS readable,
  COALESCE((
    SELECT json_agg(json_build_object(
      'name', a.attname,
      'baseType', CASE t.typtype
        WHEN 'd' THEN format_type(t.typbasetype, t.typtypmod) ELSE format_type(a.atttypid, a.atttypmod)
      END,
      'options', (
        SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)
        FROM pg_enum e
        WHERE e.enumtypid = CASE t.typtype WHEN 'd' THEN t.typbasetype ELSE t.oid END
      ),
      'generated', a.attgenerated <> '' OR a.attidentity = 'a',
      'comment', col_description(c.oid, a.attnum)
    ) ORDER BY a.attnum)
    FROM pg_attribute a
    JOIN pg_type t ON t.oid = a.atttypid
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  ), '[]') AS columns
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND NOT EXISTS (
    SELECT FROM pg_depend x WHERE x.classid = 'pg_class'::regclass AND x.objid = c.oid AND x.deptype = 'e'
  )
ORDER BY c.relname`;

/** Every table in the schema that AdminX uses. This only reads Postgres's catalog, and no rows. */
export const readFoundTables = async (query: Database["query"]): Promise<FoundTables> => {
  const { rows } = await query<{ schema: string | null }>("SELECT current_schema() AS schema");
  const details = (await query<Details>(DETAILS)).rows;
  const live = await readLiveTables(
    query,
    details.map(({ name }) => name),
  );
  const tables = details.flatMap(({ columns, ...table }) => {
    const found = live.find(({ name }) => name === table.name);
    if (!found) return []; // It was dropped in the meantime.
    const more = new Map(columns.map((column) => [column.name, column]));
    return {
      ...found,
      ...table,
      columns: found.columns.flatMap((column) => {
        const detail = more.get(column.name);
        return detail ? { ...column, ...detail } : [];
      }),
    };
  });
  return { schema: rows[0].schema, tables };
};
