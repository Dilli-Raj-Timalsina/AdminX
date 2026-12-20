import type { IEntity } from "@adminx/entities";
import { StatusCodes } from "http-status-codes";

import { type FieldErrors, ServiceResponse } from "@/common/models/service-response";
import { pool } from "@/common/utils/db";
import { env } from "@/common/utils/envConfig";
import { logger } from "@/common/utils/logger";
import { escapeLike, quoteIdent } from "@/common/utils/sql";
import { getPrimaryKeyField, isAutoTimestamp, searchableColumns, sortableColumns } from "./helpers/entity-utils";

type Values = Record<string, unknown>;
type PgError = Error & { code?: string; detail?: string; column?: string };

/** Sort by a column, ascending unless `descending`. */
export type SortKey = { column: string; descending?: boolean };

/** Which rows to list: those matching every filter and the search, in `sort` order, skipping `offset`, at most `limit`. */
export type ListQuery = {
  /** Equality filters by column name; `null` matches NULL. */
  filters?: Values;
  /** Case-insensitive text that at least one text column must contain. */
  search?: string;
  sort?: SortKey[];
  limit?: number;
  offset?: number;
};

/** One page of a list, counting pages from 1, with the number of matching rows on all pages. */
export type PageQuery = Omit<ListQuery, "limit" | "offset"> & { page: number; pageSize: number };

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

/** The WHERE clause for a list's filters and search. Their values are appended to `params`. */
const whereClause = (entity: IEntity, { filters = {}, search }: ListQuery, params: unknown[]): string => {
  const conditions = columnEntries(entity, filters).map(([column, value]) => {
    if (value === null) return `${quoteIdent(column)} IS NULL`;
    params.push(value);
    return `${quoteIdent(column)} = $${params.length}`;
  });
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

const toFailure = (operation: string, error: unknown) => {
  const pgError = error as PgError;
  const { code, detail, message } = pgError;
  if (code && CONFLICT_CODES.has(code)) {
    const text = detail ?? message;
    return ServiceResponse.failure(text, errorsFor(pgError, text), StatusCodes.CONFLICT);
  }
  if (code && BAD_INPUT_CODES.has(code)) {
    return ServiceResponse.failure(message, errorsFor(pgError, message), StatusCodes.BAD_REQUEST);
  }
  logger.error({ err: error }, `${operation} failed`);
  return ServiceResponse.failure(
    env.isProduction ? "Internal server error" : `${operation} failed: ${message}`,
    null,
    StatusCodes.INTERNAL_SERVER_ERROR,
  );
};

export class CrudService {
  /** Rows that match the query's filters and search, ordered by its sort keys and then by primary key. */
  async findAll(entity: IEntity, query: ListQuery = {}) {
    const params: unknown[] = [];
    let sql = `SELECT * FROM ${tableOf(entity)}${whereClause(entity, query, params)}${orderClause(entity, query.sort)}`;
    if (query.limit !== undefined) {
      params.push(query.limit, query.offset ?? 0);
      sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    try {
      const { rows } = await pool.query(sql, params);
      return ServiceResponse.success("Records found", rows);
    } catch (error) {
      return toFailure("findAll", error);
    }
  }

  /** How many rows match the query's filters and search. */
  async count(entity: IEntity, query: Pick<ListQuery, "filters" | "search"> = {}) {
    const params: unknown[] = [];
    const sql = `SELECT COUNT(*) AS total FROM ${tableOf(entity)}${whereClause(entity, query, params)}`;
    try {
      const { rows } = await pool.query(sql, params);
      return ServiceResponse.success("Records counted", Number(rows[0].total));
    } catch (error) {
      return toFailure("count", error);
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

  async findById(entity: IEntity, id: unknown) {
    const sql = `SELECT * FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1`;
    try {
      const { rows } = await pool.query(sql, [id]);
      return rows.length ? ServiceResponse.success("Record found", rows[0]) : notFound();
    } catch (error) {
      return toFailure("findById", error);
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
      const { rows } = await pool.query(
        sql,
        entries.map(([, value]) => value),
      );
      return ServiceResponse.success("Record created", rows[0], StatusCodes.CREATED);
    } catch (error) {
      return toFailure("create", error);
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
      const { rows } = await pool.query(sql, [...entries.map(([, value]) => value), id]);
      return rows.length ? ServiceResponse.success("Record updated", rows[0]) : notFound();
    } catch (error) {
      return toFailure("update", error);
    }
  }

  async delete(entity: IEntity, id: unknown) {
    const sql = `DELETE FROM ${tableOf(entity)} WHERE ${quoteIdent(primaryKeyOf(entity))} = $1 RETURNING *`;
    try {
      const { rows } = await pool.query(sql, [id]);
      return rows.length ? ServiceResponse.success("Record deleted", null) : notFound();
    } catch (error) {
      return toFailure("delete", error);
    }
  }
}

export const crudService = new CrudService();
