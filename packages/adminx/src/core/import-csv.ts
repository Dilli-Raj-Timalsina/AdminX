import { setImmediate as nextTurn } from "node:timers/promises";
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

import type { IEntity } from "@/entities";
import { TEXT_TYPES } from "@/entities/columns";
import { closest } from "@/entities/shape";
import {
  type EntityField,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  storedDefault,
} from "@/entities/utils";
import { type Cell, CsvError, type CsvRow, fromSpreadsheet, parseCsv } from "./csv";
import { type FieldErrors, ServiceResponse } from "./service-response";
import { errorMap } from "./zod-error";

/** A row to save, checked and with its values as the database takes them, and its number in the file. */
export type ImportedRecord = { row: number; values: Record<string, unknown> };

/** Something to correct in the file. Without a row, it's about the file as a whole. */
export type ImportProblem = { row?: number; column?: string; message: string };

/** The most problems a response lists, and the most of them its message spells out. */
const MAX_PROBLEMS = 100;
const MAX_IN_MESSAGE = 5;

const count = (number: number, thing: string) => `${number.toLocaleString("en-US")} ${thing}${number === 1 ? "" : "s"}`;

/**
 * A response for a file that can't be imported. Each error's path is the row's number, as a spreadsheet shows it, and
 * the column.
 */
export const importFailure = (problems: ImportProblem[], statusCode = StatusCodes.BAD_REQUEST) => {
  const listed = problems.slice(0, MAX_PROBLEMS);
  const shown = listed.slice(0, MAX_IN_MESSAGE).map(({ row, column, message }) => {
    const place = [row !== undefined && `Row ${row}`, column].filter(Boolean).join(", ");
    return place ? `${place}: ${message}` : message;
  });
  const more = problems.length - shown.length;
  const message = `Nothing was imported. ${shown.join("; ")}${more ? `; and ${count(more, "more problem")}` : ""}`;
  const errors: FieldErrors["errors"] = listed.map(({ row, column, message }) => ({
    in: "body",
    path: [row, column].filter((part) => part !== undefined),
    message,
  }));
  return ServiceResponse.failure(message, { errors }, statusCode);
};

class CellError extends Error {}

const BOOLEANS = new Map([
  ...["true", "t", "yes", "y", "1"].map((text) => [text, true] as const),
  ...["false", "f", "no", "n", "0"].map((text) => [text, false] as const),
]);

/** `2025-01-31 09:30:00+00`, as Postgres and other tools write a time, in the form that ISO 8601 gives it. */
const toIsoTime = (text: string) =>
  text.replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:)/, "$1T").replace(/(T.*[+-]\d{2})$/, "$1:00");

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new CellError('Expected JSON, such as {"pages": 320} or ["a", "b"]');
  }
};

/** A cell as the JSON value that the API takes for the column, or undefined when there's none. */
const toValue = (field: EntityField, cell: Cell): unknown => {
  const { type, nullable, default: value } = field.dbConfig;
  if (cell === null && value !== undefined && !nullable) return undefined; // It gets the default.
  const isText = TEXT_TYPES.has(type);
  if (isText && field.inputOptions.type !== "select" && field.key !== "id") {
    // A spreadsheet can't tell empty text from no value, so an empty cell is text where there has to be a value.
    if (cell === null) return nullable ? null : "";
    return fromSpreadsheet(cell);
  }

  const text = cell?.trim();
  if (!text) return nullable ? null : undefined;
  switch (type) {
    case "boolean": {
      const value = BOOLEANS.get(text.toLowerCase());
      if (value === undefined) throw new CellError("Expected true or false");
      return value;
    }
    case "smallint":
    case "integer":
    case "float": {
      const value = Number(text);
      if (!Number.isFinite(value)) throw new CellError("Expected a number, such as 1234.5");
      return value;
    }
    case "timestamp":
    case "timestamptz":
      return toIsoTime(text);
    case "jsonb":
      if (isMultiSelect(field) && !text.startsWith("[")) return text.split(",").map((option) => option.trim());
      return parseJson(text);
    default:
      return isText ? fromSpreadsheet(text) : text;
  }
};

/** Which field each column of the file is for, by position. Undefined for one to skip. */
const readHeader = (entity: IEntity, { row, cells }: CsvRow, problems: ImportProblem[]) => {
  const squash = (name: string) => name.trim().toLowerCase();
  const names = entity.fields.map((field) => field.dbConfig.columnName);
  const taken = new Set<EntityField>();
  return cells.map((cell) => {
    if (!cell?.trim()) return undefined;
    // People name columns after what they see in the admin panel, too.
    const field =
      entity.fields.find(({ dbConfig }) => dbConfig.columnName === cell.trim()) ??
      entity.fields.find(({ key, dbConfig, inputOptions }) =>
        [dbConfig.columnName, key, inputOptions.label].some((name) => squash(name) === squash(cell)),
      );
    if (!field) {
      const meant = closest(cell, names);
      const hint = meant ? `Did you mean "${meant}"?` : `The columns are ${names.join(", ")}.`;
      problems.push({ row, message: `There's no column "${cell.trim().slice(0, 80)}". ${hint}` });
      return undefined;
    }
    const { columnName } = field.dbConfig;
    if (taken.has(field)) problems.push({ row, column: columnName, message: "This column is in the file twice" });
    taken.add(field);
    // The database sets these. An export has them, so they're skipped rather than refused.
    return isAutoTimestamp(field) ? undefined : field;
  });
};

const readRows = (text: string): CsvRow[] | ImportProblem => {
  try {
    return parseCsv(text);
  } catch (error) {
    if (error instanceof CsvError) return { row: error.row, message: error.message };
    throw error;
  }
};

/** How many rows are checked before other requests get their turn. */
const ROWS_PER_TURN = 500;

/**
 * Reads the records in a CSV file and checks each with `schema`, the one that checks a record created through the API.
 * The first row names the columns. Returns the records, or everything there is to correct.
 */
export const readRecords = async (
  entity: IEntity,
  schema: z.ZodType,
  text: string,
  { update = false }: { update?: boolean } = {},
): Promise<{ records: ImportedRecord[] } | { problems: ImportProblem[] }> => {
  const rows = readRows(text);
  if (!Array.isArray(rows)) return { problems: [rows] };
  const [header, ...lines] = rows;
  if (!header) return { problems: [{ message: "The file is empty" }] };

  const problems: ImportProblem[] = [];
  const primaryKey = getPrimaryKeyField(entity);
  const idColumn = primaryKey.dbConfig.columnName;
  const fields = readHeader(entity, header, problems);
  if (update && !fields.includes(primaryKey)) {
    problems.push({ message: `To update records, the file needs their ${idColumn} column` });
  }
  for (const field of entity.fields) {
    const { columnName, nullable, default: value } = field.dbConfig;
    const isFilledIn =
      value !== undefined ||
      isAutoTimestamp(field) ||
      (field === primaryKey && (update || hasGeneratedPrimaryKey(field)));
    if (nullable || isFilledIn || fields.includes(field)) continue;
    problems.push({ message: `The file has no column "${columnName}", and every record needs a value for it` });
  }
  if (!lines.length) problems.push({ message: "The file has no rows below the names of its columns" });
  if (problems.length) return { problems };

  const records: ImportedRecord[] = [];
  const rowOf = new Map<unknown, number>();
  for (const [index, { row, cells }] of lines.entries()) {
    if (index > 0 && index % ROWS_PER_TURN === 0) await nextTurn();
    const values: Record<string, unknown> = {};
    const unreadable = new Set<string>();
    for (let place = 0; place < Math.max(cells.length, fields.length); place++) {
      const [field, cell = null] = [fields[place], cells[place]];
      if (!field) {
        if (cell === null || header.cells[place]?.trim()) continue;
        problems.push({ row, message: `The value in column ${place + 1} has no column name in row ${header.row}` });
        continue;
      }
      const { columnName } = field.dbConfig;
      try {
        values[columnName] = toValue(field, cell);
      } catch (error) {
        if (!(error instanceof CellError)) throw error;
        unreadable.add(columnName);
        problems.push({ row, column: columnName, message: error.message });
      }
    }

    const checked = schema.safeParse(values, { error: errorMap });
    if (!checked.success) {
      for (const { path, message } of checked.error.issues) {
        const column = String(path[0]);
        if (!unreadable.has(column)) problems.push({ row, column, message });
      }
      continue;
    }
    const record = checked.data as Record<string, unknown>;
    // An empty cell of a column that the file has. The service fills in the columns that it doesn't have.
    for (const field of fields) {
      if (field && record[field.dbConfig.columnName] === undefined) {
        record[field.dbConfig.columnName] = storedDefault(field);
      }
    }
    const id = record[idColumn];
    const sameId = id === undefined ? undefined : rowOf.get(id);
    if (sameId !== undefined) problems.push({ row, column: idColumn, message: `Row ${sameId} has this id too` });
    rowOf.set(id, row);
    records.push({ row, values: record });
  }
  return problems.length ? { problems } : { records };
};
