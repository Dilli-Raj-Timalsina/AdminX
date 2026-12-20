import type { IEntity } from "@adminx/entities";
import { StatusCodes } from "http-status-codes";

import { ServiceResponse } from "@/common/models/service-response";
import { pool } from "@/common/utils/db";
import { env } from "@/common/utils/envConfig";
import { logger } from "@/common/utils/logger";
import { quoteIdent } from "@/common/utils/sql";
import { getPrimaryKeyField, isAutoTimestamp } from "./helpers/entity-utils";

type Values = Record<string, unknown>;
type PgError = Error & { code?: string; detail?: string };

/** A slice of a list, for callers that can't take a whole table at once. */
export type Page = { limit: number; offset: number };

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

const notFound = () => ServiceResponse.failure("Record not found", null, StatusCodes.NOT_FOUND);

const toFailure = (operation: string, error: unknown) => {
  const { code, detail, message } = error as PgError;
  if (code && CONFLICT_CODES.has(code)) {
    return ServiceResponse.failure(detail ?? message, null, StatusCodes.CONFLICT);
  }
  if (code && BAD_INPUT_CODES.has(code)) {
    return ServiceResponse.failure(message, null, StatusCodes.BAD_REQUEST);
  }
  logger.error({ err: error }, `${operation} failed`);
  return ServiceResponse.failure(
    env.isProduction ? "Internal server error" : `${operation} failed: ${message}`,
    null,
    StatusCodes.INTERNAL_SERVER_ERROR,
  );
};

export class CrudService {
  /**
   * Rows whose columns equal every filter value; a `null` filter matches NULL. With a page, rows are
   * ordered by primary key so consecutive pages neither overlap nor skip rows.
   */
  async findAll(entity: IEntity, filters: Values, page?: Page) {
    const params: unknown[] = [];
    const where = columnEntries(entity, filters).map(([column, value]) => {
      if (value === null) return `${quoteIdent(column)} IS NULL`;
      params.push(value);
      return `${quoteIdent(column)} = $${params.length}`;
    });
    let sql = `SELECT * FROM ${tableOf(entity)}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
    if (page) {
      params.push(page.limit, page.offset);
      sql += ` ORDER BY ${quoteIdent(primaryKeyOf(entity))} LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    try {
      const { rows } = await pool.query(sql, params);
      return ServiceResponse.success("Records found", rows);
    } catch (error) {
      return toFailure("findAll", error);
    }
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
