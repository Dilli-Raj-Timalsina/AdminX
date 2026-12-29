import {
  type FilterOperator,
  type IDbColumnType,
  type IEntity,
  bareFilter,
  filterOperators,
  isSearchable,
  namedReferencesOf,
  referencesOf,
  titleFieldsOf,
} from "@/entities";
import { StatusCodes } from "http-status-codes";

import { AGGREGATE_LIMIT } from "@/core/aggregate-schema";
import { type ImportedRecord, importFailure } from "@/core/import-csv";
import { type FieldErrors, ServiceResponse } from "@/core/service-response";
import { escapeLike, quoteIdent } from "@/core/sql";
import { foreignKeyName } from "@/core/table-definition";
import {
  AGGREGATE_FUNCTIONS,
  type AggregateFunction,
  type DateInterval,
  type EntityField,
  aggregateColumns,
  dateColumns,
  getPrimaryKeyField,
  instantColumns,
  isAutoTimestamp,
  isOperatorObject,
  sortableColumns,
  storedDefault,
} from "@/entities/utils";
import { type Logger, silentLogger } from "@/logger";
import type { Database } from "./database";

type Values = Record<string, unknown>;
type PgError = Error & { code?: string; detail?: string; column?: string; table?: string; constraint?: string };

/**
 * Sort by a column, ascending unless `descending`. A record that the rows refer to goes by its name: sorting posts by
 * `author` puts them in the order of their authors' names.
 */
export type SortKey = { column: string; descending?: boolean };

/** Which rows to list: those matching every filter and the search, in `sort` order, skipping `offset`, at most `limit`. */
export type ListQuery = {
  /**
   * Conditions by column name: an object of operators and values, such as `{ gte: 10, lt: 20 }`, or a bare value for
   * the column's default operator, as in `{ stock: 3 }` (see filterOperators and bareFilter). A bare `null`, and
   * `null` as the value of `eq`, match NULL, and `null` as the value of `ne` matches anything else.
   */
  filters?: Values;
  /** Case-insensitive text that a text column, or the name of a record that the row refers to, must contain. */
  search?: string;
  sort?: SortKey[];
  limit?: number;
  offset?: number;
  /** Records that the rows refer to, by name, to put into them: `["author"]` for a posts table with an author_id. */
  include?: readonly string[];
};

/** One page of a list, counting pages from 1, with the number of matching rows on all pages. */
export type PageQuery = Omit<ListQuery, "limit" | "offset"> & { page: number; pageSize: number };

/** Group rows by a column's value or, for a date column, by the year, quarter, month, week or day it falls in. */
export type GroupKey = { column: string; interval?: DateInterval };

/**
 * An aggregate of the rows that match the filters and search: one group for each combination of the `groupBy` values,
 * or a single group without them, each with its row count and the requested functions of its columns.
 */
export type AggregateQuery = Pick<ListQuery, "filters" | "search" | "include"> &
  Partial<Record<AggregateFunction, string[]>> & {
    groupBy?: GroupKey[];
    /** An IANA name: the date periods of timestamptz columns are this time zone's, not the database's. */
    timeZone?: string;
    /** `count`, a grouped column, or a function of a column as `<function>.<column>`, such as `sum.price`. */
    sort?: Array<{ by: string; descending?: boolean }>;
    /** The most groups to return. */
    limit?: number;
  };

// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";
// Postgres 18 has a code of its own for ON DELETE RESTRICT.
const FOREIGN_KEY_CODES = new Set(["23503", "23001"]);
const BAD_INPUT_CODES = new Set([
  "22001",
  "22003",
  "22007",
  "22008",
  "22021",
  "22P02",
  "22P05",
  "23502",
  "23514",
  "428C9", // a value for a column that Postgres always generates
]);

const tableOf = (entity: IEntity) => quoteIdent(entity.dbConfig.tableName);
const primaryKeyOf = (entity: IEntity) => getPrimaryKeyField(entity).dbConfig.columnName;

/**
 * Keep only the entity's own columns, or with `writable` only those clients may set, leaving out the ones the
 * database fills in. Request data has already been parsed by the entity's Zod schemas; this is a second line of
 * defence so nothing else can reach the SQL text.
 */
const columnEntries = (
  entity: IEntity,
  data: Values,
  { writable = false, exclude }: { writable?: boolean; exclude?: string } = {},
): Array<[string, unknown]> => {
  const columns = new Set(
    entity.fields.filter((field) => !(writable && isAutoTimestamp(field))).map((field) => field.dbConfig.columnName),
  );
  return Object.entries(data).filter(([key, value]) => columns.has(key) && key !== exclude && value !== undefined);
};

/**
 * The row without columns that the definition doesn't have. A table can hold more than its entity shows, such as a
 * password hash, and what the definition leaves out stays in the database.
 */
const ownColumns = (entity: IEntity, row: Values): Values => {
  const own: Values = {};
  for (const { dbConfig } of entity.fields) {
    if (dbConfig.columnName in row) own[dbConfig.columnName] = row[dbConfig.columnName];
  }
  return own;
};

/**
 * A column's name, as text that ILIKE takes. The options of a select can be a Postgres enum, in a table that AdminX
 * didn't make, and Postgres doesn't compare those with text by itself.
 */
const asText = ({ dbConfig, inputOptions }: EntityField, prefix = "") =>
  `${prefix}${quoteIdent(dbConfig.columnName)}${inputOptions.type === "select" ? "::TEXT" : ""}`;

const COMPARISONS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

/** One operator's condition on a column. Its value is bound as a parameter, appended to `params`. */
const condition = (field: EntityField, operator: FilterOperator, value: unknown, params: unknown[]): string => {
  const name = quoteIdent(field.dbConfig.columnName);
  const bind = (parameter: unknown) => {
    params.push(parameter);
    return `$${params.length}`;
  };
  const list = Array.isArray(value) ? value : [value];
  switch (operator) {
    case "eq":
      return value === null ? `${name} IS NULL` : `${name} = ${bind(value)}`;
    case "ne":
      // Unlike <>, IS DISTINCT FROM is true for NULL: an empty value isn't the one named.
      return value === null ? `${name} IS NOT NULL` : `${name} IS DISTINCT FROM ${bind(value)}`;
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return `${name} ${COMPARISONS[operator]} ${bind(value)}`;
    case "in":
      return `${name} = ANY(${bind(list)})`;
    case "contains":
      return `${asText(field)} ILIKE ${bind(`%${escapeLike(String(value))}%`)} ESCAPE '\\'`;
    case "has":
      // node-postgres would send a JS array as a Postgres array, so the list goes as JSON text.
      return `${name} @> ${bind(JSON.stringify(list))}::jsonb`;
    case "null":
      return value ? `${name} IS NULL` : `${name} IS NOT NULL`;
  }
};

/**
 * The conditions of a list's filters, in the order given. Only the entity's columns, and the operators each one
 * supports, reach the SQL text: the schemas have already refused anything else, so this is a second line of defence.
 */
const filterConditions = (entity: IEntity, filters: Values, params: unknown[]): string[] => {
  const fields = new Map(entity.fields.map((field) => [field.dbConfig.columnName, field]));
  const conditions: string[] = [];
  for (const [column, filter] of Object.entries(filters)) {
    const field = fields.get(column);
    if (!field || filter === undefined) continue;
    const operators = filterOperators(field);
    const bare = isOperatorObject(filter) ? undefined : bareFilter(operators, filter);
    const entries = isOperatorObject(filter) ? Object.entries(filter) : bare ? [bare] : [];
    for (const [operator, value] of entries) {
      if (value !== undefined && operators.includes(operator as FilterOperator)) {
        conditions.push(condition(field, operator as FilterOperator, value, params));
      }
    }
  }
  return conditions;
};

/**
 * What a record is called, as text: its title field, or all of them with spaces in between, so that "Ada Lovelace" is
 * found in a first and a last name.
 */
const titleText = (entity: IEntity, prefix = ""): string => {
  const fields = titleFieldsOf(entity);
  if (fields.length === 1 && isSearchable(fields[0])) return asText(fields[0], prefix);
  return `concat_ws(' ', ${fields.map(({ dbConfig }) => `${prefix}${quoteIdent(dbConfig.columnName)}`).join(", ")})`;
};

/** The conditions of which a row must meet one to be found, for text that `placeholder` stands for. */
const searchConditions = (entity: IEntity, entities: readonly IEntity[], placeholder: string): string[] => {
  const contains = (text: string) => `${text} ILIKE ${placeholder} ESCAPE '\\'`;
  const columns = entity.fields.filter(isSearchable).map((field) => asText(field));
  if (titleFieldsOf(entity).length && !columns.includes(titleText(entity))) columns.push(titleText(entity));
  return [
    ...columns.map(contains),
    ...namedReferencesOf(entity, entities).map(({ field, target }) => {
      // Inside the parentheses, "r" is always this table, whatever the other one is called.
      const records = `SELECT "r".${quoteIdent(primaryKeyOf(target))} FROM ${tableOf(target)} AS "r"`;
      return `${quoteIdent(field.dbConfig.columnName)} IN (${records} WHERE ${contains(titleText(target, '"r".'))})`;
    }),
  ];
};

/** The WHERE clause for a list's filters and search. Their values are appended to `params`. */
const whereClause = (
  entity: IEntity,
  entities: readonly IEntity[],
  { filters = {}, search }: ListQuery,
  params: unknown[],
): string => {
  const conditions = filterConditions(entity, filters, params);
  if (search) {
    // One parameter, used by every condition, so that Postgres gets exactly as many parameters as the text names.
    const found = searchConditions(entity, entities, `$${params.length + 1}`);
    if (found.length) params.push(`%${escapeLike(search)}%`);
    conditions.push(found.length ? `(${found.join(" OR ")})` : "FALSE"); // Nothing in this table can contain it.
  }
  return conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
};

/** Something that rows are sorted by, as SQL. */
type OrderKey = {
  name: string;
  descending: boolean;
  /** Whether every row has a value for it. */
  required: boolean;
};

/**
 * The rows that `where` leaves, and what they're sorted by: the sort keys and then the primary key, so that consecutive
 * pages neither overlap nor skip rows. To sort by the names of other records, it joins their tables to the rows. The
 * aliases of both are fixed, so it doesn't matter what the tables are called, or that a table refers to itself.
 */
const sortedRows = (entity: IEntity, entities: readonly IEntity[], where: string, sort: readonly SortKey[] = []) => {
  const sortable = new Set(sortableColumns(entity));
  const primaryKey = primaryKeyOf(entity);
  const joined = namedReferencesOf(entity, entities).filter(({ name }) => sort.some(({ column }) => column === name));
  const own = (column: string) => `${joined.length ? '"row".' : ""}${quoteIdent(column)}`;
  const keys = sort.flatMap(({ column, descending = false }) => {
    const index = joined.findIndex(({ name }) => name === column);
    const names =
      index >= 0
        ? titleFieldsOf(joined[index].target).map(({ dbConfig }) => `"r${index}".${quoteIdent(dbConfig.columnName)}`)
        : sortable.has(column)
          ? [own(column)]
          : [];
    return names.map((name): OrderKey => ({ name, descending, required: index < 0 && column === primaryKey }));
  });
  if (!sort.some(({ column }) => column === primaryKey)) {
    keys.push({ name: own(primaryKey), descending: false, required: true });
  }

  const joins = joined.map(
    ({ field, target }, index) =>
      ` LEFT JOIN ${tableOf(target)} AS "r${index}" ON "r${index}".${quoteIdent(primaryKeyOf(target))} = ${own(field.dbConfig.columnName)}`,
  );
  const rows = `${tableOf(entity)}${where}`;
  return {
    keys,
    /** A column of the entity's own table, as SQL. */
    own,
    isJoined: joins.length > 0,
    from: joins.length ? `(SELECT * FROM ${rows}) AS "row"${joins.join("")}` : rows,
  };
};

const orderClause = (keys: readonly OrderKey[]): string =>
  ` ORDER BY ${keys.map(({ name, descending }) => `${name}${descending ? " DESC" : ""}`).join(", ")}`;

/**
 * The condition for the rows that come after one, by its values of the sort keys as text. With an OFFSET instead, rows
 * that are added or deleted meanwhile would shift the others, and Postgres would read all the ones before each time.
 */
const afterCondition = (keys: readonly OrderKey[], last: Array<string | null>, params: unknown[]): string => {
  const after: string[] = [];
  const same: string[] = [];
  for (const [index, { name, descending, required }] of keys.entries()) {
    const value = last[index];
    const bound = value === null ? undefined : `$${params.push(value)}`;
    // Postgres puts empty values last, or first in descending order.
    let isAfter: string | undefined;
    if (descending) isAfter = bound ? `${name} < ${bound}` : `${name} IS NOT NULL`;
    else if (required) isAfter = `${name} > ${bound}`;
    else if (bound) isAfter = `(${name} > ${bound} OR ${name} IS NULL)`;
    if (isAfter) after.push([...same, isAfter].join(" AND "));
    same.push(bound ? `${name} = ${bound}` : `${name} IS NULL`);
  }
  return `(${after.join(" OR ")})`;
};

/** How many rows an export reads at a time. */
export const EXPORT_BATCH = 2_000;

/**
 * How an export reads times: as text, in the form that ISO 8601 gives them. A TIMESTAMPTZ would lose its microseconds
 * as a JavaScript Date. A TIMESTAMP gets the text that `queryTypes` returns for it, so files and responses agree.
 */
const TIME_AS_TEXT: Partial<Record<IDbColumnType, (name: string) => string>> = {
  timestamp: (name) => `to_jsonb(${name}) #>> '{}'`,
  timestamptz: (name) => `(to_jsonb(${name} AT TIME ZONE 'UTC') #>> '{}') || 'Z'`,
};

const notFound = () => ServiceResponse.failure("Record not found", null, StatusCodes.NOT_FOUND);

// The SQL for each date interval and function comes from these tables, never from the request.
const INTERVALS: Record<DateInterval, string> = {
  year: "'year'",
  quarter: "'quarter'",
  month: "'month'",
  week: "'week'",
  day: "'day'",
};
const FUNCTIONS: Record<AggregateFunction, string> = { sum: "SUM", avg: "AVG", min: "MIN", max: "MAX" };
// What Postgres raises for a time zone it doesn't know.
const INVALID_PARAMETER_VALUE = "22023";

/** node-postgres returns COUNT, and SUM and AVG of integers, as text, because they can exceed JavaScript's numbers. */
const toNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The columns of the key that an error names, as in `Key (sku, warehouse)=(D-1, A) already exists.`, in any language. */
const keyColumns = ({ detail }: PgError): string[] =>
  detail
    ?.match(/^[^()]*\(([^()]*)\)=\(/)?.[1]
    .split(",")
    .map((name) => name.trim())
    .filter((name) => IDENTIFIER.test(name)) ?? [];

const errorsIn = (columns: readonly string[], message: string): FieldErrors | null =>
  columns.length ? { errors: columns.map((name) => ({ in: "body", path: [name], message })) } : null;

const lowerCase = (name: string) => name.toLowerCase();

export type CrudServiceOptions = {
  /** Every entity, for the ones that refer to each other. */
  entities?: readonly IEntity[];
  logger?: Logger;
  /** Put the database's message in 500 responses. Off in production, where it could reveal internals. */
  exposeErrors?: boolean;
};

const toFailure = (
  operation: string,
  error: unknown,
  { logger = silentLogger, exposeErrors = false }: CrudServiceOptions,
) => {
  const pgError = error as PgError;
  const { code, column, detail, message } = pgError;
  if (code === UNIQUE_VIOLATION || (code && FOREIGN_KEY_CODES.has(code))) {
    const text = detail ?? message;
    const columns = code === UNIQUE_VIOLATION ? keyColumns(pgError) : [];
    return ServiceResponse.failure(text, errorsIn(columns, text), StatusCodes.CONFLICT);
  }
  if (code && BAD_INPUT_CODES.has(code)) {
    const columns = column && IDENTIFIER.test(column) ? [column] : [];
    return ServiceResponse.failure(message, errorsIn(columns, message), StatusCodes.BAD_REQUEST);
  }
  logger.error(`${operation} failed`, error);
  return ServiceResponse.failure(
    exposeErrors ? `${operation} failed: ${message}` : "Internal server error",
    null,
    StatusCodes.INTERNAL_SERVER_ERROR,
  );
};

/** The column with the id of a record that isn't there, and what to say about it. Undefined for any other error. */
const missingReference = (entity: IEntity, entities: readonly IEntity[], error: PgError) => {
  if (!error.code || !FOREIGN_KEY_CODES.has(error.code) || error.table !== entity.dbConfig.tableName) return undefined;
  const [column, ...others] = keyColumns(error);
  const reference = referencesOf(entity, entities).find(({ field }) => field.dbConfig.columnName === column);
  if (!reference || others.length) return undefined;
  const what = lowerCase(reference.target.display.singularName);
  return { column, messageFor: (id: unknown) => `No ${what} has the id ${JSON.stringify(id)}` };
};

/**
 * Says which record a create or update refers to that isn't there. Undefined when that isn't what the error is about,
 * such as when it's about a foreign key that the definitions don't have.
 */
const missingRecord = (entity: IEntity, entities: readonly IEntity[], data: Values, error: PgError) => {
  const found = missingReference(entity, entities, error);
  if (!found) return undefined;
  const { column, messageFor } = found;
  const message = messageFor(data[column]);
  return ServiceResponse.failure(`${column}: ${message}`, errorsIn([column], message), StatusCodes.CONFLICT);
};

/** Says what keeps a record from being deleted: the records that refer to it, or to one that would go with it. */
const stillReferredTo = (entity: IEntity, entities: readonly IEntity[], { code, table, constraint }: PgError) => {
  if (!code || !FOREIGN_KEY_CODES.has(code) || !table) return undefined;
  const other = entities.find(({ dbConfig }) => dbConfig.tableName === table);
  const field = other?.fields.find(({ dbConfig }) => foreignKeyName(other, dbConfig.columnName) === constraint);
  const target = entities.find(({ key }) => key === field?.dbConfig.references);
  const what = target && target !== entity ? `${lowerCase(target.display.pluralName)} that would go with it` : "it";
  const records = `${other === entity ? "other " : ""}${other ? lowerCase(other.display.pluralName) : `rows of the table ${table}`}`;
  return ServiceResponse.failure(
    `Can't delete this ${lowerCase(entity.display.singularName)}: ${records} still refer to ${what}. Change or delete those first.`,
    null,
    StatusCodes.CONFLICT,
  );
};

/**
 * The values of a new record, with the definition's defaults where there are none. The table has the same defaults, for
 * whatever else writes to it, but only once it's been migrated.
 */
const withDefaults = (entity: IEntity, data: Values): Values => {
  const values = { ...data };
  for (const field of entity.fields) {
    const { columnName } = field.dbConfig;
    if (values[columnName] === undefined) values[columnName] = storedDefault(field);
  }
  return values;
};

/**
 * These records as rows of the table, for a FROM. They go into one parameter as JSON, however many there are, and the
 * table's own column types read the values, so it doesn't matter how the table was made. `given` are the columns that
 * the file has. The others in `names` have a default, which is only for the records that are new.
 */
const recordSet = (entity: IEntity, records: readonly ImportedRecord[], params: unknown[]) => {
  const isGiven = ({ columnName }: EntityField["dbConfig"]) =>
    records.some(({ values }) => values[columnName] !== undefined);
  const columns = entity.fields
    .filter((field) => !isAutoTimestamp(field))
    .map((field) => field.dbConfig)
    .filter((column) => isGiven(column) || column.default !== undefined);
  const rows = records.map(({ values: data }) => {
    const values = withDefaults(entity, data);
    return Object.fromEntries(
      columns.map(({ columnName, type }) => {
        const value = values[columnName];
        // The schema has made JSON text of these, which is what a parameter for one value has to be.
        return [columnName, type === "jsonb" && typeof value === "string" ? JSON.parse(value) : value];
      }),
    );
  });
  params.push(JSON.stringify(rows));
  return {
    names: columns.map(({ columnName }) => quoteIdent(columnName)),
    given: columns.filter(isGiven).map(({ columnName }) => quoteIdent(columnName)),
    source: `jsonb_populate_recordset(NULL::${tableOf(entity)}, $${params.length}::jsonb)`,
  };
};

/** The INSERT for some columns of a source. An id in the file counts, also where Postgres always generates one. */
const insertFrom = (entity: IEntity, names: readonly string[], source: string): string => {
  const overriding = names.includes(quoteIdent(primaryKeyOf(entity))) ? " OVERRIDING SYSTEM VALUE" : "";
  return `INSERT INTO ${tableOf(entity)} (${names.join(", ")})${overriding} SELECT ${names.join(", ")} FROM ${source}`;
};

/**
 * Changes the records whose id is in the table, in the columns that the file has, and creates the others: the parts of
 * a WITH. It isn't an INSERT with ON CONFLICT, which Postgres refuses for a record that's there already when the table
 * needs a value in a column that the definition leaves out.
 */
const updateOrInsert = (entity: IEntity, records: readonly ImportedRecord[], params: unknown[]): string[] => {
  const id = quoteIdent(primaryKeyOf(entity));
  const { names, given, source } = recordSet(entity, records, params);
  const assignments = given.filter((name) => name !== id).map((name) => `${name} = "adminx_file".${name}`);
  for (const { dbConfig } of entity.fields) {
    if (dbConfig.autoTimestamp === "update") assignments.push(`${quoteIdent(dbConfig.columnName)} = now()`);
  }
  const table = `${tableOf(entity)} AS "adminx_row"`;
  const isSame = `"adminx_row".${id} = "adminx_file".${id}`;
  const existing = assignments.length
    ? `UPDATE ${table} SET ${assignments.join(", ")} FROM "adminx_file" WHERE ${isSame} RETURNING "adminx_row".${id}`
    : `SELECT "adminx_row".${id} FROM ${table}, "adminx_file" WHERE ${isSame}`;
  const isNew = `NOT EXISTS (SELECT FROM "adminx_updated" WHERE "adminx_updated".${id} = "adminx_file".${id})`;
  return [
    `"adminx_file" AS (SELECT ${names.join(", ")} FROM ${source})`,
    `"adminx_updated" AS (${existing})`,
    `"adminx_created" AS (${insertFrom(entity, names, `"adminx_file"`)} WHERE ${isNew})`,
  ];
};

/**
 * A conflict, with the rows of the file that have the values it's about, as in `Key (sku, warehouse)=(D-1, A) already
 * exists.` Undefined for other errors, and when no row can be found.
 */
const importError = (
  entity: IEntity,
  entities: readonly IEntity[],
  error: PgError,
  records: readonly ImportedRecord[],
) => {
  const { code, detail = "" } = error;
  if (code !== UNIQUE_VIOLATION && !(code && FOREIGN_KEY_CODES.has(code))) return undefined;
  const columns = keyColumns(error);
  const key = /\)=\((.*)\)/s.exec(detail)?.[1];
  const found = records.filter(({ values }) => columns.map((name) => String(values[name])).join(", ") === key);
  if (!columns.length || !found.length) return undefined;
  const [column] = columns;
  const missing = missingReference(entity, entities, error);
  return importFailure(
    found.map(({ row, values }) => ({ row, column, message: missing?.messageFor(values[column]) ?? detail })),
    StatusCodes.CONFLICT,
  );
};

/** Runs each operation's SQL for any entity, on the database it was given. */
export class CrudService {
  private readonly entities: readonly IEntity[];

  constructor(
    private readonly db: Pick<Database, "query">,
    private readonly options: CrudServiceOptions = {},
  ) {
    this.entities = options.entities ?? [];
  }

  /**
   * The rows with the records that they refer to: each under its name, or null when a row refers to none. The records
   * are read as they are on their own, with one query for each table.
   */
  private async withRecords<Row extends Values>(entity: IEntity, rows: Row[], include: readonly string[] = []) {
    const wanted = referencesOf(entity, this.entities).filter(
      ({ name, field }) => include.includes(name) && rows.some((row) => field.dbConfig.columnName in row),
    );
    if (!wanted.length) return rows;
    const idIn = (row: Row, { field }: (typeof wanted)[number]) => row[field.dbConfig.columnName] ?? null;
    const records = new Map<IEntity, Map<string, Values>>();
    await Promise.all(
      [...new Set(wanted.map(({ target }) => target))].map(async (target) => {
        const references = wanted.filter((reference) => reference.target === target);
        const ids = new Set(rows.flatMap((row) => references.map((reference) => idIn(row, reference))));
        ids.delete(null);
        const primaryKey = primaryKeyOf(target);
        const sql = `SELECT * FROM ${tableOf(target)} WHERE ${quoteIdent(primaryKey)} = ANY($1)`;
        const found: Values[] = ids.size ? (await this.db.query(sql, [[...ids]])).rows : [];
        records.set(target, new Map(found.map((record) => [String(record[primaryKey]), ownColumns(target, record)])));
      }),
    );
    return rows.map((row) => ({
      ...row,
      ...Object.fromEntries(
        wanted.map((reference) => [
          reference.name,
          records.get(reference.target)?.get(String(idIn(row, reference))) ?? null,
        ]),
      ),
    }));
  }

  /** Rows that match the query's filters and search, ordered by its sort keys and then by primary key. */
  async findAll(entity: IEntity, query: ListQuery = {}) {
    const params: unknown[] = [];
    const where = whereClause(entity, this.entities, query, params);
    const { from, isJoined, keys } = sortedRows(entity, this.entities, where, query.sort);
    let sql = `SELECT ${isJoined ? '"row".*' : "*"} FROM ${from}${orderClause(keys)}`;
    if (query.limit !== undefined) {
      params.push(query.limit, query.offset ?? 0);
      sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    try {
      const { rows } = await this.db.query(sql, params);
      const own = rows.map((row) => ownColumns(entity, row));
      return ServiceResponse.success("Records found", await this.withRecords(entity, own, query.include));
    } catch (error) {
      return toFailure("findAll", error, this.options);
    }
  }

  /** How many rows match the query's filters and search. */
  async count(entity: IEntity, query: Pick<ListQuery, "filters" | "search"> = {}) {
    const params: unknown[] = [];
    const sql = `SELECT COUNT(*) AS total FROM ${tableOf(entity)}${whereClause(entity, this.entities, query, params)}`;
    try {
      const { rows } = await this.db.query(sql, params);
      return ServiceResponse.success("Records counted", Number(rows[0].total));
    } catch (error) {
      return toFailure("count", error, this.options);
    }
  }

  /** One page of rows, plus the number of matching rows on all pages: what the REST list endpoint returns. */
  async findPage(entity: IEntity, { page, pageSize, ...query }: PageQuery) {
    const [rows, total] = await Promise.all([
      this.findAll(entity, { ...query, limit: pageSize, offset: (page - 1) * pageSize }),
      this.count(entity, query),
    ]);
    if (!rows.success) return rows;
    if (!total.success) return total;
    return ServiceResponse.success("Records found", {
      rows: rows.responseObject,
      total: total.responseObject,
      page,
      pageSize,
    });
  }

  /**
   * Every row that matches the query's filters and search, in its order, in batches that are read as they're needed.
   * The first one is read right away, so a query that fails gets a response of its own. A connection is in use only
   * while a batch is read, however slowly they're taken. Rows that change meanwhile are exported as they are by then.
   */
  async exportRows(entity: IEntity, query: Pick<ListQuery, "filters" | "search" | "sort"> = {}) {
    const { keys, own, isJoined } = sortedRows(entity, this.entities, "", query.sort);
    // Text gets a name of its own, because ORDER BY takes a name for that of a result before that of a column.
    const times = new Map<string, string>();
    const columns = entity.fields.map(({ dbConfig: { columnName, type } }, index) => {
      const time = TIME_AS_TEXT[type]?.(own(columnName));
      if (!time) return own(columnName);
      times.set(columnName, `adminx_time_${index}`);
      return `${time} AS "adminx_time_${index}"`;
    });
    columns.push(...keys.map(({ name }, index) => `${name}::TEXT AS "adminx_key_${index}"`));
    const read = async (last?: Values): Promise<Values[]> => {
      const params: unknown[] = [];
      const where = whereClause(entity, this.entities, query, params);
      let { from } = sortedRows(entity, this.entities, where, query.sort);
      if (last) {
        const values = keys.map((_, index) => last[`adminx_key_${index}`] as string | null);
        from += ` ${where && !isJoined ? "AND" : "WHERE"} ${afterCondition(keys, values, params)}`;
      }
      params.push(EXPORT_BATCH);
      const sql = `SELECT ${columns.join(", ")} FROM ${from}${orderClause(keys)} LIMIT $${params.length}`;
      const { rows } = await this.db.query(sql, params);
      for (const row of rows) for (const [column, name] of times) row[column] = row[name];
      return rows;
    };
    const { logger = silentLogger } = this.options;
    async function* batches(first: Values[]) {
      let rows = first;
      while (rows.length) {
        yield rows;
        if (rows.length < EXPORT_BATCH) return;
        try {
          rows = await read(rows[rows.length - 1]);
        } catch (error) {
          logger.error("exportRows failed", error);
          throw error;
        }
      }
    }
    try {
      return ServiceResponse.success("Records found", batches(await read()));
    } catch (error) {
      return toFailure("exportRows", error, this.options);
    }
  }

  /**
   * Creates these records, all of them or none. With `update`, one whose id is in the table already changes that
   * record, in the columns that the file has. `readRecords` has checked them.
   */
  async importRows(entity: IEntity, records: readonly ImportedRecord[], { update = false } = {}) {
    const { columnName: id, type } = getPrimaryKeyField(entity).dbConfig;
    const table = tableOf(entity);
    const given = records.filter(({ values }) => values[id] !== undefined);
    const generated = records.filter(({ values }) => values[id] === undefined);
    const ids = given.map(({ values }) => values[id]);

    // One statement, so Postgres makes all of it or nothing, whatever connection it runs on.
    const params: unknown[] = [];
    const insert = (some: readonly ImportedRecord[]) => {
      const { names, source } = recordSet(entity, some, params);
      return insertFrom(entity, names, source);
    };
    const isUpdate = update && given.length > 0;
    const parts = isUpdate ? updateOrInsert(entity, given, params) : [];
    if (!isUpdate && given.length) parts.push(`"adminx_given" AS (${insert(given)})`);
    if (generated.length) parts.push(`"adminx_generated" AS (${insert(generated)})`);
    const sql = `WITH ${parts.join(", ")} SELECT${isUpdate ? ' COUNT(*) AS total FROM "adminx_updated"' : ""}`;

    try {
      if (ids.length && (type === "integer" || type === "smallint")) {
        // Postgres counts ids up by itself, and would come to the ones in the file later. Now it goes on after them.
        const sequence = "pg_get_serial_sequence($1, $2)::regclass";
        const highest = (ids as number[]).reduce((a, b) => Math.max(a, b));
        const params = [table, id, highest];
        await this.db.query(`SELECT setval(${sequence}, GREATEST($3, nextval(${sequence})))`, params);
      }
      const { rows } = await this.db.query(sql, params);
      const updated = isUpdate ? Number(rows[0].total) : 0;
      return ServiceResponse.success("Records imported", { created: records.length - updated, updated });
    } catch (error) {
      return (
        importError(entity, this.entities, error as PgError, records) ?? toFailure("importRows", error, this.options)
      );
    }
  }

  /**
   * Groups the matching rows and summarizes each group: its row count, and the requested functions of its columns.
   * Groups are ordered by the sort keys, then by the grouped columns. A date bucket is its first day, as YYYY-MM-DD.
   * Included records go into the group, next to the column that refers to them.
   */
  async aggregate(entity: IEntity, query: AggregateQuery = {}) {
    const params: unknown[] = [];
    const groupable = new Set(sortableColumns(entity));
    const dates = new Set(dateColumns(entity));
    const groups = (query.groupBy ?? []).filter(
      (key, index, keys) =>
        groupable.has(key.column) && keys.findIndex(({ column }) => column === key.column) === index,
    );
    const instants = new Set(instantColumns(entity));
    // A column of instants as clocks in the requested time zone show it.
    const localTime = (column: string) => {
      if (!query.timeZone || !instants.has(column)) return quoteIdent(column);
      params.push(query.timeZone);
      return `${quoteIdent(column)} AT TIME ZONE $${params.length}`;
    };
    const select = groups.map(({ column, interval }, index) => {
      const value =
        interval && dates.has(column)
          ? `to_char(date_trunc(${INTERVALS[interval]}, ${localTime(column)}), 'YYYY-MM-DD')`
          : quoteIdent(column);
      return `${value} AS "g${index}"`;
    });
    select.push('COUNT(*) AS "count"');

    // The requested functions, plus any the sort names, each once. Aliases are generated, so no name from the request
    // reaches the SQL text other than through quoteIdent.
    const metrics: Array<{ fn: AggregateFunction; column: string; alias: string }> = [];
    const metricAlias = (fn: AggregateFunction, column: string) => {
      if (!aggregateColumns(entity, fn).includes(column)) return undefined;
      let metric = metrics.find((candidate) => candidate.fn === fn && candidate.column === column);
      if (!metric) {
        metric = { fn, column, alias: `a${metrics.length}` };
        metrics.push(metric);
      }
      return `"${metric.alias}"`;
    };
    for (const fn of AGGREGATE_FUNCTIONS) {
      for (const column of query[fn] ?? []) metricAlias(fn, column);
    }

    const order: string[] = [];
    for (const { by, descending } of query.sort ?? []) {
      const [fn, column] = by.split(".");
      const group = groups.findIndex((key) => key.column === by);
      const alias =
        by === "count"
          ? '"count"'
          : group >= 0
            ? `"g${group}"`
            : column !== undefined && (AGGREGATE_FUNCTIONS as readonly string[]).includes(fn)
              ? metricAlias(fn as AggregateFunction, column)
              : undefined;
      if (alias && !order.some((key) => key.startsWith(alias))) order.push(`${alias}${descending ? " DESC" : ""}`);
    }
    for (let index = 0; index < groups.length; index++) {
      if (!order.some((key) => key.startsWith(`"g${index}"`))) order.push(`"g${index}"`);
    }
    select.push(...metrics.map(({ fn, column, alias }) => `${FUNCTIONS[fn]}(${quoteIdent(column)}) AS "${alias}"`));

    const limit = query.limit ?? AGGREGATE_LIMIT.default;
    const { filters, search } = query;
    const where = whereClause(entity, this.entities, { filters, search }, params);
    let sql = `SELECT ${select.join(", ")} FROM ${tableOf(entity)}${where}`;
    if (groups.length) {
      // One row more than the limit tells whether more groups exist.
      params.push(limit + 1);
      sql += ` GROUP BY ${groups.map((_, index) => index + 1).join(", ")} ORDER BY ${order.join(", ")} LIMIT $${params.length}`;
    }

    try {
      const { rows } = await this.db.query(sql, params);
      const shown: Values[] = rows.slice(0, limit);
      const valuesOf = (row: Values) =>
        Object.fromEntries(groups.map(({ column }, index) => [column, row[`g${index}`]]));
      const grouped = await this.withRecords(entity, shown.map(valuesOf), query.include);
      const toGroup = (row: Values, index: number) => {
        const result: Values = { group: grouped[index], count: Number(row.count) };
        for (const { fn, column, alias } of metrics) {
          const value = fn === "sum" || fn === "avg" ? toNumber(row[alias]) : row[alias];
          result[fn] = { ...(result[fn] as Values | undefined), [column]: value };
        }
        return result;
      };
      return ServiceResponse.success("Records aggregated", {
        groups: shown.map(toGroup),
        hasMore: rows.length > limit,
      });
    } catch (error) {
      // Postgres and Node don't know exactly the same time zones.
      const { code, message } = error as PgError;
      if (query.timeZone && code === INVALID_PARAMETER_VALUE) {
        return ServiceResponse.failure(message, null, StatusCodes.BAD_REQUEST);
      }
      return toFailure("aggregate", error, this.options);
    }
  }

  /** The record with this id, with the records it refers to that `include` names. */
  async findById(entity: IEntity, id: unknown, { include }: Pick<ListQuery, "include"> = {}) {
    const sql = `SELECT * FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1`;
    try {
      const { rows } = await this.db.query(sql, [id]);
      const own = rows.map((row) => ownColumns(entity, row));
      const [row] = await this.withRecords(entity, own, include);
      return row ? ServiceResponse.success("Record found", row) : notFound();
    } catch (error) {
      return toFailure("findById", error, this.options);
    }
  }

  async create(entity: IEntity, data: Values) {
    const entries = columnEntries(entity, withDefaults(entity, data), { writable: true });
    const sql = entries.length
      ? `INSERT INTO ${tableOf(entity)} (${entries.map(([column]) => quoteIdent(column)).join(", ")}) VALUES (${entries
          .map((_, i) => `$${i + 1}`)
          .join(", ")}) RETURNING *`
      : `INSERT INTO ${tableOf(entity)} DEFAULT VALUES RETURNING *`;
    try {
      const { rows } = await this.db.query(
        sql,
        entries.map(([, value]) => value),
      );
      return ServiceResponse.success("Record created", ownColumns(entity, rows[0]), StatusCodes.CREATED);
    } catch (error) {
      return missingRecord(entity, this.entities, data, error as PgError) ?? toFailure("create", error, this.options);
    }
  }

  async update(entity: IEntity, id: unknown, data: Values) {
    const primaryKey = primaryKeyOf(entity);
    const entries = columnEntries(entity, data, { writable: true, exclude: primaryKey });
    if (entries.length === 0) {
      return ServiceResponse.failure("Provide at least one field to update", null, StatusCodes.BAD_REQUEST);
    }
    const assignments = entries.map(([column], i) => `${quoteIdent(column)} = $${i + 1}`);
    for (const field of entity.fields) {
      if (field.dbConfig.autoTimestamp === "update")
        assignments.push(`${quoteIdent(field.dbConfig.columnName)} = now()`);
    }
    const sql = `UPDATE ${tableOf(entity)} SET ${assignments.join(", ")} WHERE ${quoteIdent(primaryKey)} = $${entries.length + 1} RETURNING *`;
    try {
      const { rows } = await this.db.query(sql, [...entries.map(([, value]) => value), id]);
      return rows.length ? ServiceResponse.success("Record updated", ownColumns(entity, rows[0])) : notFound();
    } catch (error) {
      return missingRecord(entity, this.entities, data, error as PgError) ?? toFailure("update", error, this.options);
    }
  }

  async delete(entity: IEntity, id: unknown) {
    const sql = `DELETE FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1 RETURNING *`;
    try {
      const { rows } = await this.db.query(sql, [id]);
      return rows.length ? ServiceResponse.success("Record deleted", null) : notFound();
    } catch (error) {
      return stillReferredTo(entity, this.entities, error as PgError) ?? toFailure("delete", error, this.options);
    }
  }
}
