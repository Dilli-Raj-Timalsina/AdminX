import { type IDbColumnType, type IEntity, type IEntityField, isSearchable, isSortable } from "@adminx/entities";

import { quoteIdent } from "@/common/utils/sql";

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

/** Fail fast at boot on definitions that would otherwise break at request time. */
export const assertValidEntities = (entities: IEntity[]): void => {
  const tableNames = new Set<string>();
  for (const entity of entities) {
    const { tableName } = entity.dbConfig;
    quoteIdent(tableName);
    if (tableNames.has(tableName)) {
      throw new Error(`Two entities use the table name "${tableName}"`);
    }
    tableNames.add(tableName);

    getPrimaryKeyField(entity);

    const columnNames = new Set<string>();
    for (const field of entity.fields) {
      const { columnName } = field.dbConfig;
      quoteIdent(columnName);
      if (columnNames.has(columnName)) {
        throw new Error(`Entity "${entity.key}" has two fields using the column "${columnName}"`);
      }
      columnNames.add(columnName);

      if (isAutoTimestamp(field) && !DATE_TIME_TYPES.has(field.dbConfig.type)) {
        throw new Error(
          `Entity "${entity.key}" sets autoTimestamp on "${columnName}", which needs a date, timestamp or timestamptz column`,
        );
      }
      if (isMultiSelect(field) && (field.dbConfig.type !== "jsonb" || !field.inputOptions.selectOptions?.length)) {
        throw new Error(
          `Entity "${entity.key}" uses a multi-select input on "${columnName}", which needs a jsonb column and selectOptions`,
        );
      }
    }
  }
};
