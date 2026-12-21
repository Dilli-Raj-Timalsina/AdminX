// The entity format and the rules the server and the admin panel share. Safe to import in a browser: nothing here
// depends on Node.js, Express or Postgres.

export {
  FILTER_OPERATORS,
  type FilterOperator,
  bareFilter,
  defaultFilterOperator,
  filterOperators,
  isSearchable,
  isSortable,
} from "./columns";
export {
  INPUT_TYPES_BY_DB_TYPE,
  defineEntity,
  isInputTypeAllowed,
  resolveEntity,
  toLabel,
  toSnakeCase,
} from "./define";
export type {
  EntityDefinition,
  FieldDefinition,
  IDbColumnType,
  IEntity,
  IEntityField,
  IEntityRelation,
  IEntityRelationType,
} from "./types";