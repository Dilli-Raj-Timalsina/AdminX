import { isSearchable, isSortable } from "./columns";
import type { IDbColumnType, IEntity, IEntityField } from "./types";

import { MAX_IDENTIFIER_LENGTH, isIdentifier } from "../core/sql";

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

const DATE_TIME_TYPES = new Set<IDbColumnType>(["date", "timestamp", "timestamptz"]);

/** The database sets this column's value (see `dbConfig.autoTimestamp`), so clients never send it. */
export const isAutoTimestamp = (field: EntityField): boolean => field.dbConfig.autoTimestamp !== undefined;

/** A multi-select keeps the chosen option values as a JSON array, in a jsonb column (checked at boot). */
export const isMultiSelect = (field: EntityField): boolean => field.inputOptions.type === "multi-select";

/** The columns a list's `search` looks in: the text columns. The admin panel shares the rule (see isSearchable). */
export const searchableColumns = (entity: IEntity): string[] =>
  entity.fields.filter(isSearchable).map((field) => field.dbConfig.columnName);

/** The columns a list can be sorted by: all but jsonb. The admin panel shares the rule (see isSortable). */
export const sortableColumns = (entity: IEntity): string[] =>
  entity.fields.filter(isSortable).map((field) => field.dbConfig.columnName);

const NUMBER_TYPES = new Set<IDbColumnType>(["smallint", "integer", "float"]);

const columnsOfTypes = (entity: IEntity, types: Set<IDbColumnType>): string[] =>
  entity.fields.filter((field) => types.has(field.dbConfig.type)).map((field) => field.dbConfig.columnName);

/** The date and timestamp columns: an aggregate can group them by year, quarter, month, week or day. */
export const dateColumns = (entity: IEntity): string[] => columnsOfTypes(entity, DATE_TIME_TYPES);

/** The ways an aggregate can summarize a column, besides counting the rows. */
export const AGGREGATE_FUNCTIONS = ["sum", "avg", "min", "max"] as const;
export type AggregateFunction = (typeof AGGREGATE_FUNCTIONS)[number];

const RANGE_TYPES = new Set<IDbColumnType>([...NUMBER_TYPES, ...DATE_TIME_TYPES]);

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

/**
 * Why a name can't be a table or column name, or undefined when it can. Postgres names in AdminX are plain
 * identifiers, the same rule `quoteIdent` enforces.
 */
export const identifierProblem = (name: string): string | undefined => {
  if (!name) return "is empty";
  if (!isIdentifier(name)) return "may use only letters, digits and underscores, and must start with a letter or _";
  if (name.length > MAX_IDENTIFIER_LENGTH) return `is ${name.length} characters long, and may have at most 63`;
  return undefined;
};

/** A definition problem that stops AdminX from starting, and where it is. */
export type EntityProblem = {
  message: string;
  /** The entity's index in the list that was checked. */
  entity: number;
  /** The field's index in the entity's `fields`, for a problem with one field. */
  field?: number;
  /** What to change. `fields` means a field is missing. */
  property: "tableName" | "fields" | "columnName" | "type" | "inputType" | "selectOptions" | "indexes";
};

/**
 * Every problem with these resolved entities that would stop AdminX from starting, or break requests later. An empty
 * list means AdminX accepts them. The admin panel's designer checks its drafts with this, and the server with
 * `assertValidEntities`.
 */
export const findEntityProblems = (entities: IEntity[]): EntityProblem[] => {
  const problems: EntityProblem[] = [];
  const tableNames = new Set<string>();

  entities.forEach((entity, entityIndex) => {
    const problem = (property: EntityProblem["property"], message: string, field?: number) =>
      problems.push({ message, entity: entityIndex, property, ...(field !== undefined && { field }) });

    const { tableName } = entity.dbConfig;
    const tableNameProblem = identifierProblem(tableName);
    if (tableNameProblem) {
      problem("tableName", `Invalid SQL identifier: ${JSON.stringify(tableName)}. A table name ${tableNameProblem}.`);
    } else if (tableNames.has(tableName)) {
      problem("tableName", `Two entities use the table name "${tableName}"`);
    }
    tableNames.add(tableName);

    if (!entity.fields.some((field) => field.key === "id")) {
      problem("fields", `Entity "${entity.key}" must define a field with key "id" (its primary key)`);
    }

    const columnNames = new Set<string>();
    entity.fields.forEach((field, fieldIndex) => {
      const { columnName } = field.dbConfig;
      const columnNameProblem = identifierProblem(columnName);
      if (columnNameProblem) {
        problem(
          "columnName",
          `Invalid SQL identifier: ${JSON.stringify(columnName)}. A column name ${columnNameProblem}.`,
          fieldIndex,
        );
      } else if (columnNames.has(columnName)) {
        problem("columnName", `Entity "${entity.key}" has two fields using the column "${columnName}"`, fieldIndex);
      }
      columnNames.add(columnName);

      if (isAutoTimestamp(field) && !DATE_TIME_TYPES.has(field.dbConfig.type)) {
        problem(
          "type",
          `Entity "${entity.key}" sets autoTimestamp on "${columnName}", which needs a date, timestamp or timestamptz column`,
          fieldIndex,
        );
      }
      if (isMultiSelect(field) && field.dbConfig.type !== "jsonb") {
        problem(
          "inputType",
          `Entity "${entity.key}" uses a multi-select input on "${columnName}", which needs a jsonb column and selectOptions`,
          fieldIndex,
        );
      } else if (isMultiSelect(field) && !field.inputOptions.selectOptions?.length) {
        problem(
          "selectOptions",
          `Entity "${entity.key}" uses a multi-select input on "${columnName}", which needs a jsonb column and selectOptions`,
          fieldIndex,
        );
      }
    });

    for (const index of entity.dbConfig.indexes ?? []) {
      if (!index.fields.length) problem("indexes", `Entity "${entity.key}" has an index with no fields`);
      for (const name of index.fields) {
        if (!entity.fields.some((f) => f.key === name || f.dbConfig.columnName === name)) {
          problem("indexes", `Entity "${entity.key}" has an index on unknown field "${name}"`);
        }
      }
    }
  });

  return problems;
};

/** Fail fast at boot on definitions that would otherwise break at request time, with the first problem found. */
export const assertValidEntities = (entities: IEntity[]): void => {
  const [first] = findEntityProblems(entities);
  if (first) throw new Error(first.message);
};
