import type { IDbColumnType, IEntity } from "@adminx/entities";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import {
  type EntityField,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  searchableColumns,
  sortableColumns,
} from "./entity-utils";

// For .openapi({ readOnly }) below. Extending twice is a no-op.
extendZodWithOpenApi(z);

type Shape = Record<string, z.ZodTypeAny>;

const STRING_TYPES = new Set(["char", "varchar", "text"]);

const FORMAT_HINTS: Partial<Record<IDbColumnType, string>> = {
  date: "A date, such as 2025-01-31.",
  timestamp: "A date-time, such as 2025-01-31T09:30:00.",
  timestamptz: "A date-time, such as 2025-01-31T09:30:00Z.",
  jsonb: "Any JSON value.",
};

const AUTO_TIMESTAMP_HINTS = {
  create: "Set by the server when the row is created.",
  update: "Set by the server when the row is created or updated.",
} as const;

/**
 * How a field is described in the API docs and MCP tool schemas: its label, then its help text, whether the server
 * sets it, and its value format.
 */
export const describeField = (field: EntityField): string => {
  const { autoTimestamp, type } = field.dbConfig;
  const details = [
    field.inputOptions.helpText,
    autoTimestamp && AUTO_TIMESTAMP_HINTS[autoTimestamp],
    isMultiSelect(field) ? "A list of the options, each at most once." : FORMAT_HINTS[type],
  ].filter(Boolean);
  return details.length ? `${field.inputOptions.label}: ${details.join(" ")}` : field.inputOptions.label;
};

const dateString = () => z.string().refine((value) => !Number.isNaN(Date.parse(value)), { message: "Invalid date" });

/** The values a select or multi-select field offers. */
const optionValues = (field: EntityField): [string, ...string[]] | undefined => {
  const options = field.inputOptions.selectOptions;
  return options?.length ? (options.map((option) => option.value) as [string, ...string[]]) : undefined;
};

/**
 * The Zod type of a column value as it appears in a JSON request body. jsonb values come out as parsed JSON;
 * inputSchema turns them into JSON text for the database.
 */
const valueSchema = (field: EntityField): z.ZodTypeAny => {
  const { type } = field.dbConfig;
  const values = optionValues(field);
  if (field.inputOptions.type === "select" && values && STRING_TYPES.has(type)) {
    return z.enum(values);
  }
  if (isMultiSelect(field) && values) {
    // A JSON array of the chosen values, each once. assertValidEntities makes sure the column is jsonb.
    const chosen = z.array(z.enum(values));
    const required = field.inputOptions.required;
    return (required ? chosen.min(1, { message: "Choose at least one option" }) : chosen).transform((list) => [
      ...new Set(list),
    ]);
  }

  switch (type) {
    case "char":
      return z.string().max(1);
    case "varchar":
      return z.string().max(255);
    case "text":
      return z.string();
    case "smallint":
      return z.number().int().min(-32_768).max(32_767);
    case "integer":
      return z.number().int().min(-2_147_483_648).max(2_147_483_647);
    case "float":
      return z.number();
    case "boolean":
      return z.boolean();
    case "date":
    case "timestamp":
    case "timestamptz":
      return dateString();
    case "uuid":
      return z.string().uuid();
    case "jsonb":
      return z.unknown().refine((value) => value !== undefined, { message: "Required" });
    default:
      throw new Error(`unsupported type: ${type}`);
  }
};

/** A column value in a create/update body, with the field's required/saveOptions rules applied. */
const inputSchema = (field: EntityField): z.ZodTypeAny => {
  let schema = valueSchema(field);

  const { label, required } = field.inputOptions;
  if (required && schema instanceof z.ZodString) {
    schema = schema.min(1, { message: `${label} is required` });
  }

  const { trim, validate, transform } = field.saveOptions ?? {};
  if (trim) {
    schema = z.preprocess((value) => (typeof value === "string" ? value.trim() : value), schema);
  }
  if (validate) {
    schema = schema.superRefine((value, ctx) => {
      let error: string | undefined;
      try {
        error = validate(value)?.error;
      } catch {
        error = "Invalid value";
      }
      if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
    });
  }
  if (transform) {
    schema = schema.transform((value) => transform(value));
  }
  if (field.dbConfig.type === "jsonb") {
    // Last, so validate and transform see the parsed value. node-postgres would turn a JS array into a Postgres
    // array literal, so the database gets JSON text.
    schema = schema.transform((value) => JSON.stringify(value));
  }
  if (field.dbConfig.nullable) {
    schema = schema.nullable().optional();
  }
  return schema.describe(describeField(field));
};

/** A filter value from the query string, where everything arrives as text. */
const queryValueSchema = (field: EntityField): z.ZodTypeAny | null => {
  switch (field.dbConfig.type) {
    case "boolean":
      return z.enum(["true", "false"]).transform((value) => value === "true");
    case "smallint":
    case "integer":
      return z
        .string()
        .regex(/^-?\d+$/, "Expected an integer")
        .transform(Number);
    case "float":
      return z
        .string()
        .refine((value) => value.trim() !== "" && Number.isFinite(Number(value)), "Expected a number")
        .transform(Number);
    case "uuid":
      return z.string().uuid();
    case "date":
    case "timestamp":
    case "timestamptz":
      return dateString();
    case "jsonb":
      return null; // not filterable by plain equality
    default:
      return z.string();
  }
};

/** A column value as the API returns it. */
const responseValueSchema = (field: EntityField): z.ZodTypeAny => {
  const values = optionValues(field);
  if (isMultiSelect(field) && values) return z.array(z.enum(values));
  return field.dbConfig.type === "jsonb" ? z.unknown() : valueSchema(field);
};

/** Shape of a stored row, used for response documentation. */
export const generateEntitySchema = (entity: IEntity) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const schema = responseValueSchema(field);
    const described = (field.dbConfig.nullable ? schema.nullable() : schema).describe(describeField(field));
    shape[field.dbConfig.columnName] = isAutoTimestamp(field) ? described.openapi({ readOnly: true }) : described;
  }
  return z.object(shape);
};

/**
 * POST body. Keys that aren't entity columns are stripped when parsing, and so are columns the database sets
 * (`autoTimestamp`). A uuid or integer primary key is optional because Postgres generates it.
 */
export const generateCreateSchema = (entity: IEntity) => {
  const primaryKey = getPrimaryKeyField(entity);
  const shape: Shape = {};
  for (const field of entity.fields) {
    if (isAutoTimestamp(field)) continue;
    const schema = inputSchema(field);
    shape[field.dbConfig.columnName] =
      field === primaryKey && hasGeneratedPrimaryKey(field) ? schema.optional() : schema;
  }
  return z.object(shape);
};

/**
 * PATCH body: any subset of the create fields. The primary key can't be changed. With `strict`, keys
 * that aren't columns are rejected instead of stripped.
 */
export const generateUpdateSchema = (entity: IEntity, { strict = false } = {}) => {
  const primaryKey = getPrimaryKeyField(entity).dbConfig.columnName;
  const shape: Shape = Object.fromEntries(
    Object.entries(generateCreateSchema(entity).shape).filter(([column]) => column !== primaryKey),
  );
  const schema = z.object(shape).partial();
  return (strict ? schema.strict() : schema).refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    { message: "Provide at least one field to update" },
  );
};

/** Page sizes of the REST list endpoint. */
const LIST_PAGE_SIZE = { default: 25, max: 100 } as const;

/** Query parameters of the REST list endpoint that aren't column filters. */
const LIST_PARAMS = ["page", "pageSize", "sort", "search"] as const;
const RESERVED_LIST_PARAMS = new Set<string>(LIST_PARAMS);

export const MAX_SORT_KEYS = 5;
const MAX_SEARCH_LENGTH = 200;

/**
 * Equality filters on columns, as query-string values. Unknown keys are rejected so typos don't silently match
 * everything. A column named like a list parameter (see LIST_PARAMS) can't be filtered in the query string.
 */
export const generateFilterSchema = (entity: IEntity) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const { columnName } = field.dbConfig;
    const schema = queryValueSchema(field);
    if (schema && !RESERVED_LIST_PARAMS.has(columnName)) {
      shape[columnName] = schema.optional().describe(describeField(field));
    }
  }
  return z.object(shape).strict();
};

/** `sort` in the query string: column names separated by commas, each prefixed with `-` to sort descending. */
const sortSchema = (entity: IEntity) => {
  const sortable = sortableColumns(entity);
  const allowed = new Set(sortable);
  const primaryKey = getPrimaryKeyField(entity).dbConfig.columnName;
  const [first = primaryKey, second] = sortable.filter((column) => column !== primaryKey);
  const example = second ? `-${first},${second}` : `-${first}`;
  return z
    .string()
    .transform((value, ctx) => {
      const keys = value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((name) => (name.startsWith("-") ? { column: name.slice(1), descending: true } : { column: name }));
      const unknown = keys.find((key) => !allowed.has(key.column));
      if (unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Can't sort by "${unknown.column}". Sortable columns: ${sortable.join(", ")}`,
        });
        return z.NEVER;
      }
      if (keys.length > MAX_SORT_KEYS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Sort by at most ${MAX_SORT_KEYS} columns` });
        return z.NEVER;
      }
      return keys;
    })
    .optional()
    .describe(
      `Columns to sort by, separated by commas, such as ${example}. A leading - sorts that column in descending order. Rows are then ordered by primary key. Sortable columns: ${sortable.join(", ")}.`,
    );
};

/**
 * `search`, for entities with text columns: text that one of them must contain. Empty text, as an HTML form sends
 * for an empty box, searches for nothing, like an empty `sort`.
 */
export const searchSchema = (entity: IEntity) =>
  z
    .string()
    .trim()
    .max(MAX_SEARCH_LENGTH)
    .transform((text) => text || undefined)
    .optional()
    .describe(
      `Case-insensitive text that one of these columns must contain: ${searchableColumns(entity).join(", ")}. Empty text matches every row.`,
    );

/**
 * GET list query: the column filters, plus `page`, `pageSize`, `sort` and, when the entity has text columns,
 * `search`. Unknown keys are rejected.
 */
export const generateListQuerySchema = (entity: IEntity) => {
  const shape: Shape = {
    ...generateFilterSchema(entity).shape,
    page: z.coerce.number().int().min(1).default(1).describe("The page to return, counting from 1."),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIST_PAGE_SIZE.max)
      .default(LIST_PAGE_SIZE.default)
      .describe("How many rows a page holds."),
    sort: sortSchema(entity),
  };
  if (searchableColumns(entity).length) shape.search = searchSchema(entity);
  return z.object(shape).strict();
};

/** The primary key as a JSON value, for MCP tools. REST reads it from the URL instead (see crud-model). */
export const generateIdSchema = (entity: IEntity) => {
  const field = getPrimaryKeyField(entity);
  return valueSchema(field).describe(describeField(field));
};

/**
 * Equality filters as JSON values, for MCP list tools: numbers and booleans arrive typed, and `null`
 * matches NULL. jsonb columns can't be compared this way. Unknown keys are rejected.
 */
export const generateWhereSchema = (entity: IEntity) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    if (field.dbConfig.type === "jsonb") continue;
    const schema = valueSchema(field);
    shape[field.dbConfig.columnName] = (field.dbConfig.nullable ? schema.nullable() : schema)
      .optional()
      .describe(describeField(field));
  }
  return z.object(shape).strict();
};
