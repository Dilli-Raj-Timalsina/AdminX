import { type FilterOperator, type IEntity, bareFilter, filterOperators } from "@/entities";
import { StatusCodes } from "http-status-codes";

import { AGGREGATE_LIMIT } from "@/core/aggregate-schema";
import { type FieldErrors, ServiceResponse } from "@/core/service-response";
import { escapeLike, quoteIdent } from "@/core/sql";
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
type PgError = Error & { code?: string; detail?: string; column?: string };

/** Sort by a column, ascending unless `descending`. */
export type SortKey = { column: string; descending?: boolean };

/** Which rows to list: those matching every filter and the search, in `sort` order, skipping `offset`, at most `limit`. */
export type ListQuery = {
  /**
   * Conditions by column name: an object of operators and values, such as `{ gte: 10, lt: 20 }`, or a bare value for
   * the column's default operator, as in `{ stock: 3 }` (see filterOperators and bareFilter). A bare `null`, and
   * `null` as the value of `eq`, match NULL, and `null` as the value of `ne` matches anything else.
   */
  filters?: Values;
  /** Case-insensitive text that at least one text column must contain. */
  search?: string;
  sort?: SortKey[];
  limit?: number;
  offset?: number;
};

/** One page of a list, counting pages from 1, with the number of matching rows on all pages. */
export type PageQuery = Omit<ListQuery, "limit" | "offset"> & { page: number; pageSize: number };

/** Group rows by a column's value or, for a date column, by the year, quarter, month, week or day it falls in. */
export type GroupKey = { column: string; interval?: DateInterval };

/**
 * An aggregate of the rows that match the filters and search: one group for each combination of the `groupBy` values,
 * or a single group without them, each with its row count and the requested functions of its columns.
 */
export type AggregateQuery = Pick<ListQuery, "filters" | "search"> &
  Partial<Record<AggregateFunction, string[]>> & {
    groupBy?: GroupKey[];
    /** `count`, a grouped column, or a function of a column as `<function>.<column>`, such as `sum.price`. */
    sort?: Array<{ by: string; descending?: boolean }>;
    /** The most groups to return. */
    limit?: number;
  };

/** How many groups an aggregate returns when the query doesn't say. */

// https://www.postgresql.org/docs/current/errcodes-appendix.html
const CONFLICT_CODES = new Set(["23505", "23503"]); // unique / foreign key violation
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

/** The WHERE clause for a list's filters and search. Their values are appended to `params`. */
const whereClause = (entity: IEntity, { filters = {}, search }: ListQuery, params: unknown[]): string => {
  const conditions = filterConditions(entity, filters, params);
  if (search) {
    const columns = searchableColumns(entity);
    if (columns.length) {
      // One parameter, used by every column, so that Postgres gets exactly as many parameters as the text names.
      params.push(`%${escapeLike(search)}%`);
      const placeholder = `$${params.length}`;
      conditions.push(
        `(${columns.map((column) => `${quoteIdent(column)} ILIKE ${placeholder} ESCAPE '\\'`).join(" OR ")})`,
      );
    } else {
      conditions.push("FALSE"); // no text column can contain it
    }
  }
  return conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
};

/** ORDER BY the sort keys, then the primary key, so consecutive pages neither overlap nor skip rows. */
const orderClause = (entity: IEntity, sort: SortKey[] = []): string => {
  const sortable = new Set(sortableColumns(entity));
  const primaryKey = primaryKeyOf(entity);
  const keys = sort.filter((key) => sortable.has(key.column));
  if (!keys.some((key) => key.column === primaryKey)) keys.push({ column: primaryKey });
  return ` ORDER BY ${keys.map((key) => `${quoteIdent(key.column)}${key.descending ? " DESC" : ""}`).join(", ")}`;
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

/**
 * The body properties a Postgres error is about, so clients can show it on those inputs: the columns of a unique
 * violation's key, as in `Key (sku, warehouse)=(D-1, A) already exists.`, or the error's own column.
 */
const errorsFor = ({ code, detail, column }: PgError, message: string): FieldErrors | null => {
  const columns =
    code === "23505"
      ? (detail
          ?.match(/^Key \(([^)]*)\)=/)?.[1]
          .split(",")
          .map((name) => name.trim()) ?? [])
      : column
        ? [column]
        : [];
  const named = columns.filter((name) => IDENTIFIER.test(name));
  return named.length ? { errors: named.map((name) => ({ in: "body", path: [name], message })) } : null;
};

export type CrudServiceOptions = {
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
  const { code, detail, message } = pgError;
  if (code && CONFLICT_CODES.has(code)) {
    const text = detail ?? message;
    return ServiceResponse.failure(text, errorsFor(pgError, text), StatusCodes.CONFLICT);
  }
  if (code && BAD_INPUT_CODES.has(code)) {
    return ServiceResponse.failure(message, errorsFor(pgError, message), StatusCodes.BAD_REQUEST);
  }
  logger.error(`${operation} failed`, error);
  return ServiceResponse.failure(
    exposeErrors ? `${operation} failed: ${message}` : "Internal server error",
    null,
    StatusCodes.INTERNAL_SERVER_ERROR,
  );
};

/** Runs each operation's SQL for any entity, on the database it was given. */
export class CrudService {
  constructor(
    private readonly db: Pick<Database, "query">,
    private readonly options: CrudServiceOptions = {},
  ) {}

  /** Rows that match the query's filters and search, ordered by its sort keys and then by primary key. */
  async findAll(entity: IEntity, query: ListQuery = {}) {
    const params: unknown[] = [];
    let sql = `SELECT * FROM ${tableOf(entity)}${whereClause(entity, query, params)}${orderClause(entity, query.sort)}`;
    if (query.limit !== undefined) {
      params.push(query.limit, query.offset ?? 0);
      sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    try {
      const { rows } = await this.db.query(sql, params);
      return ServiceResponse.success("Records found", rows);
    } catch (error) {
      return toFailure("findAll", error, this.options);
    }
  }

  /** How many rows match the query's filters and search. */
  async count(entity: IEntity, query: Pick<ListQuery, "filters" | "search"> = {}) {
    const params: unknown[] = [];
    const sql = `SELECT COUNT(*) AS total FROM ${tableOf(entity)}${whereClause(entity, query, params)}`;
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
    let sql = `SELECT ${select.join(", ")} FROM ${tableOf(entity)}${whereClause(entity, { filters, search }, params)}`;
    if (groups.length) {
      // One row more than the limit tells whether more groups exist.
      params.push(limit + 1);
      sql += ` GROUP BY ${groups.map((_, index) => index + 1).join(", ")} ORDER BY ${order.join(", ")} LIMIT $${params.length}`;
    }

    try {
      const { rows } = await this.db.query(sql, params);
      const toGroup = (row: Values) => {
        const result: Values = {
          group: Object.fromEntries(groups.map(({ column }, index) => [column, row[`g${index}`]])),
          count: Number(row.count),
        };
        for (const { fn, column, alias } of metrics) {
          const value = fn === "sum" || fn === "avg" ? toNumber(row[alias]) : row[alias];
          result[fn] = { ...(result[fn] as Values | undefined), [column]: value };
        }
        return result;
      };
      return ServiceResponse.success("Records aggregated", {
        groups: rows.slice(0, limit).map(toGroup),
        hasMore: rows.length > limit,
      });
    } catch (error) {
      return toFailure("aggregate", error, this.options);
    }
  }

  async findById(entity: IEntity, id: unknown) {
    const sql = `SELECT * FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1`;
    try {
      const { rows } = await this.db.query(sql, [id]);
      return rows.length ? ServiceResponse.success("Record found", rows[0]) : notFound();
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
      return toFailure("create", error, this.options);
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
      return toFailure("update", error, this.options);
    }
  }

  async delete(entity: IEntity, id: unknown) {
    const sql = `DELETE FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1 RETURNING *`;
    try {
      const { rows } = await this.db.query(sql, [id]);
      return rows.length ? ServiceResponse.success("Record deleted", null) : notFound();
    } catch (error) {
      return toFailure("delete", error, this.options);
    }
  }
}
