import type { Database } from "@/core/database";

/** A column as it is in the database. */
export type LiveColumn = {
  name: string;
  /** As Postgres writes it, such as "character varying(255)". */
  type: string;
  /** Whether it refuses NULL. */
  required: boolean;
  /** Whether Postgres fills it in when an INSERT leaves it out: from a default, or because it generates the value. */
  filled: boolean;
  /** Whether that default is the current time, as AdminX sets it. */
  stamped: boolean;
};

export type LiveIndex = {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  /** Whether it belongs to a constraint, which is then what has to be dropped. */
  constraint: boolean;
  /** Whether it's one that AdminX could have made: a B-tree of whole columns, for every row. */
  plain: boolean;
};

export type LiveTable = {
  name: string;
  /** Its pg_class.relkind: "r" for a table, "p" for a partitioned one, "v" for a view, "i" for an index… */
  kind: string;
  columns: LiveColumn[];
  indexes: LiveIndex[];
};

const LIVE_TABLES = `
SELECT c.relname AS name, c.relkind AS kind,
  COALESCE((
    SELECT json_agg(json_build_object(
      'name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod),
      'required', a.attnotnull,
      'filled', a.atthasdef OR a.attidentity <> '',
      'stamped', COALESCE(pg_get_expr(d.adbin, d.adrelid) = 'now()', false)
    ) ORDER BY a.attnum)
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  ), '[]') AS columns,
  COALESCE((
    SELECT json_agg(json_build_object(
      'name', i.relname,
      'columns', ARRAY(
        SELECT a.attname
        FROM unnest(x.indkey) WITH ORDINALITY AS k (attnum, place)
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
        WHERE k.place <= x.indnkeyatts
        ORDER BY k.place
      ),
      'unique', x.indisunique,
      'primary', x.indisprimary,
      'constraint', EXISTS (
        SELECT FROM pg_constraint k WHERE k.conindid = x.indexrelid AND k.contype IN ('p', 'u', 'x')
      ),
      'plain', x.indisvalid AND x.indpred IS NULL AND x.indexprs IS NULL AND m.amname = 'btree'
    ) ORDER BY i.relname)
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    JOIN pg_am m ON m.oid = i.relam
    WHERE x.indrelid = c.oid
  ), '[]') AS indexes
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND c.relname = ANY($1::text[])
ORDER BY c.relname`;

/**
 * What has these names in the schema where AdminX creates its tables: the first one that exists in the connection's
 * search_path. Names that nothing has are left out.
 */
export const readLiveTables = async (query: Database["query"], names: readonly string[]): Promise<LiveTable[]> =>
  (await query<LiveTable>(LIVE_TABLES, [names])).rows;
