import {
  type FilterOperator,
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
import { type FieldErrors, ServiceResponse } from "@/core/service-response";
import { escapeLike, quoteIdent } from "@/core/sql";
import { foreignKeyName } from "@/core/table-definition";
import {
  AGGREGATE_FUNCTIONS,
  type AggregateFunction,
  type DateInterval,
  aggregateColumns,
  dateColumns,
  getPrimaryKeyField,
  isAutoTimestamp,
  isOperatorObject,
  searchableColumns,
  sortableColumns,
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
    /** `count`, a grouped column, or a function of a column as `<function>.<column>`, such as `sum.price`. */
    sort?: Array<{ by: string; descending?: boolean }>;
    /** The most groups to return. */
    limit?: number;
  };

// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";
// Postgres 18 has a code of its own for ON DELETE RESTRICT.
const FOREIGN_KEY_CODES = new Set(["23503", "23001"]);
const BAD_INPUT_CODES = new Set(["22001", "22003", "22007", "22008", "22P02", "23502", "23514"]);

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

const COMPARISONS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

/** One operator's condition on a column. Its value is bound as a parameter, appended to `params`. */
const condition = (column: string, operator: FilterOperator, value: unknown, params: unknown[]): string => {
  const name = quoteIdent(column);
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
      return `${name} ILIKE ${bind(`%${escapeLike(String(value))}%`)} ESCAPE '\\'`;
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
        conditions.push(condition(column, operator as FilterOperator, value, params));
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
  const columns = fields.map(({ dbConfig }) => `${prefix}${quoteIdent(dbConfig.columnName)}`);
  return fields.length === 1 && isSearchable(fields[0]) ? columns[0] : `concat_ws(' ', ${columns.join(", ")})`;
};

/** The conditions of which a row must meet one to be found, for text that `placeholder` stands for. */
const searchConditions = (entity: IEntity, entities: readonly IEntity[], placeholder: string): string[] => {
  const contains = (text: string) => `${text} ILIKE ${placeholder} ESCAPE '\\'`;
  const columns = searchableColumns(entity).map((column) => quoteIdent(column));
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

/**
 * The rows that `where` leaves, in the order of the sort keys and then of the primary key, so that consecutive pages
 * neither overlap nor skip rows. To sort by the names of other records, it joins their tables to the rows. The aliases
 * of both are fixed, so it doesn't matter what the tables are called, or that a table refers to itself.
 */
const selectRows = (
  entity: IEntity,
  entities: readonly IEntity[],
  where: string,
  sort: readonly SortKey[] = [],
): string => {
  const sortable = new Set(sortableColumns(entity));
  const joined = namedReferencesOf(entity, entities).filter(({ name }) => sort.some(({ column }) => column === name));
  const own = (column: string) => `${joined.length ? '"row".' : ""}${quoteIdent(column)}`;
  const keys = sort.flatMap(({ column, descending }) => {
    const index = joined.findIndex(({ name }) => name === column);
    const names =
      index >= 0
        ? titleFieldsOf(joined[index].target).map(({ dbConfig }) => `"r${index}".${quoteIdent(dbConfig.columnName)}`)
        : sortable.has(column)
          ? [own(column)]
          : [];
    return names.map((name) => `${name}${descending ? " DESC" : ""}`);
  });
  const primaryKey = primaryKeyOf(entity);
  if (!sort.some(({ column }) => column === primaryKey)) keys.push(own(primaryKey));

  const rows = `SELECT * FROM ${tableOf(entity)}${where}`;
  const joins = joined.map(
    ({ field, target }, index) =>
      ` LEFT JOIN ${tableOf(target)} AS "r${index}" ON "r${index}".${quoteIdent(primaryKeyOf(target))} = ${own(field.dbConfig.columnName)}`,
  );
  const from = joins.length ? `SELECT "row".* FROM (${rows}) AS "row"${joins.join("")}` : rows;
  return `${from} ORDER BY ${keys.join(", ")}`;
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

/**
 * Says which record a create or update refers to that isn't there. Undefined when that isn't what the error is about,
 * such as when it's about a foreign key that the definitions don't have.
 */
const missingRecord = (entity: IEntity, entities: readonly IEntity[], data: Values, error: PgError) => {
  if (!error.code || !FOREIGN_KEY_CODES.has(error.code) || error.table !== entity.dbConfig.tableName) return undefined;
  const [column, ...others] = keyColumns(error);
  const reference = referencesOf(entity, entities).find(({ field }) => field.dbConfig.columnName === column);
  if (!reference || others.length) return undefined;
  const message = `No ${lowerCase(reference.target.display.singularName)} has the id ${JSON.stringify(data[column])}`;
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
        records.set(target, new Map(found.map((record) => [String(record[primaryKey]), record])));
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
    let sql = selectRows(entity, this.entities, where, query.sort);
    if (query.limit !== undefined) {
      params.push(query.limit, query.offset ?? 0);
      sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    try {
      const { rows } = await this.db.query(sql, params);
      return ServiceResponse.success("Records found", await this.withRecords(entity, rows, query.include));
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
    const select = groups.map(({ column, interval }, index) => {
      const name = quoteIdent(column);
      const value =
        interval && dates.has(column) ? `to_char(date_trunc(${INTERVALS[interval]}, ${name}), 'YYYY-MM-DD')` : name;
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
      return toFailure("aggregate", error, this.options);
    }
  }

  /** The record with this id, with the records it refers to that `include` names. */
  async findById(entity: IEntity, id: unknown, { include }: Pick<ListQuery, "include"> = {}) {
    const sql = `SELECT * FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1`;
    try {
      const { rows } = await this.db.query(sql, [id]);
      const [row] = await this.withRecords(entity, rows, include);
      return row ? ServiceResponse.success("Record found", row) : notFound();
    } catch (error) {
      return toFailure("findById", error, this.options);
    }
  }

  async create(entity: IEntity, data: Values) {
    const entries = columnEntries(entity, data, { writable: true });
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
      return ServiceResponse.success("Record created", rows[0], StatusCodes.CREATED);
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
      return rows.length ? ServiceResponse.success("Record updated", rows[0]) : notFound();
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
