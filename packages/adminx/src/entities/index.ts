// The entity format and the rules the server and the admin panel share. Safe to import in a browser: nothing here
// depends on Node.js, Express or Postgres.

export { EntityDefinitionError, type EntityProblem, findEntityProblems } from "./check";
export {
  FILTER_OPERATORS,
  type FilterOperator,
  INTEGER_RANGES,
  MAX_LENGTHS,
  bareFilter,
  defaultFilterOperator,
  filterOperators,
  isSearchable,
  isSortable,
} from "./columns";
export { defineEntity } from "./define";
export { COLUMN_INPUT_TYPES, resolveEntity, toLabel, toSnakeCase } from "./resolve";
export { type FieldRules, brokenRules, describeRules, fieldRules } from "./rules";
export type {
  EntityDefinition,
  FieldDefinition,
  IDbColumnType,
  IEntity,
  IEntityField,
  IEntityRelation,
  IEntityRelationType,
} from "./types";
