import { DATE_TIME_TYPES, NUMBER_TYPES, RANGE_TYPES, isSearchable, isSortable } from "./columns";
import { namedReferencesOf } from "./references";
import type { IDbColumnType, IEntity, IEntityField } from "./types";

export type EntityField = IEntityField<IDbColumnType>;

/** Every entity needs a field with key "id"; it becomes the table's primary key and the `:id` route param. */
export const getPrimaryKeyField = (entity: IEntity): EntityField => {
  const field = entity.fields.find((f) => f.key === "id");
  if (!field) {
    throw new Error(`Entity "${entity.key}" must define a field with key "id" (its primary key)`);
  }
  return field;
};

/** Postgres fills in uuid (gen_random_uuid) and integer (identity) primary keys, so clients may omit them. */
export const hasGeneratedPrimaryKey = (field: EntityField): boolean =>
  field.dbConfig.type === "uuid" || field.dbConfig.type === "integer" || field.dbConfig.type === "smallint";

/** The database sets this column's value (see `dbConfig.autoTimestamp`), so clients never send it. */
export const isAutoTimestamp = (field: EntityField): boolean => field.dbConfig.autoTimestamp !== undefined;

/**
 * The field's default as the database takes it in a parameter: JSON text for a jsonb column. Undefined when it has none.
 */
export const storedDefault = ({ dbConfig: { type, default: value } }: EntityField): unknown =>
  type === "jsonb" && value !== undefined ? JSON.stringify(value) : value;

/** Whether creating a record takes a value for this field: it can't be empty, and nothing else fills it in. */
export const isRequiredOnCreate = (entity: IEntity, field: EntityField): boolean =>
  !field.dbConfig.nullable &&
  field.dbConfig.default === undefined &&
  !isAutoTimestamp(field) &&
  !(field === getPrimaryKeyField(entity) && hasGeneratedPrimaryKey(field));

/** True when a value is a string with U+0000, or a JSON array/object holding one in any string or key. */
export const hasNul = (value: unknown, seen = new Set<object>()): boolean => {
  if (typeof value === "string") return value.includes("\0");
  if (value === null || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => hasNul(item, seen));
  return Object.entries(value).some(([key, entry]) => key.includes("\0") || hasNul(entry, seen));
};

/** A multi-select keeps the chosen option values as a JSON array, in a jsonb column (checked at boot). */
export const isMultiSelect = (field: EntityField): boolean => field.inputOptions.type === "multi-select";

/** The text columns, which a list's `search` looks in, besides names of records (see searchesOf). */
export const searchableColumns = (entity: IEntity): string[] =>
  entity.fields.filter(isSearchable).map((field) => field.dbConfig.columnName);

/** The columns a list can be sorted by: all but jsonb. The admin panel shares the rule (see isSortable). */
export const sortableColumns = (entity: IEntity): string[] =>
  entity.fields.filter(isSortable).map((field) => field.dbConfig.columnName);

/** What a list can be sorted by: its columns, and the records it refers to, such as author, which go by their names. */
export const sortNames = (entity: IEntity, entities: readonly IEntity[]): string[] => [
  ...sortableColumns(entity),
  ...namedReferencesOf(entity, entities).map(({ name }) => name),
];

const columnsOfTypes = (entity: IEntity, types: ReadonlySet<IDbColumnType>): string[] =>
  entity.fields.filter((field) => types.has(field.dbConfig.type)).map((field) => field.dbConfig.columnName);

/** The date and timestamp columns: an aggregate can group them by year, quarter, month, week or day. */
export const dateColumns = (entity: IEntity): string[] => columnsOfTypes(entity, DATE_TIME_TYPES);

const INSTANT_TYPES: ReadonlySet<IDbColumnType> = new Set(["timestamptz"]);

/** The columns that hold instants: which day, or other period, one falls in depends on the time zone. */
export const instantColumns = (entity: IEntity): string[] => columnsOfTypes(entity, INSTANT_TYPES);

/** The ways an aggregate can summarize a column, besides counting the rows. */
export const AGGREGATE_FUNCTIONS = ["sum", "avg", "min", "max"] as const;
export type AggregateFunction = (typeof AGGREGATE_FUNCTIONS)[number];

/** The columns an aggregate function takes: numbers for `sum` and `avg`, and numbers and dates for `min` and `max`. */
export const aggregateColumns = (entity: IEntity, fn: AggregateFunction): string[] =>
  columnsOfTypes(entity, fn === "sum" || fn === "avg" ? NUMBER_TYPES : RANGE_TYPES);

/** The date buckets an aggregate can group a date column by, as in `created_at:month`. */
export const DATE_INTERVALS = ["year", "quarter", "month", "week", "day"] as const;
export type DateInterval = (typeof DATE_INTERVALS)[number];

/** Whether a list filter is an object of operators, such as `{ gte: 10 }`, rather than a bare value. */
export const isOperatorObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);

/** "a User", "an Insight": the indefinite article for an entity name, by its first letter. */
export const withArticle = (name: string): string => `${/^[aeio]/i.test(name) ? "an" : "a"} ${name}`;

/** Index definitions may name fields by key or by column name. */
export const resolveColumnName = (entity: IEntity, name: string): string => {
  const field = entity.fields.find((f) => f.key === name || f.dbConfig.columnName === name);
  if (!field) {
    throw new Error(`Entity "${entity.key}" has an index on unknown field "${name}"`);
  }
  return field.dbConfig.columnName;
};
