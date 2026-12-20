import type { IDbColumnType, IEntityField } from "./types";

type Field = IEntityField<IDbColumnType>;

const TEXT_TYPES = new Set<IDbColumnType>(["char", "varchar", "text"]);

/** Whether a list's `search` looks in this field. It looks in the text columns. */
export const isSearchable = (field: Field): boolean => TEXT_TYPES.has(field.dbConfig.type);

/** Whether a list can be sorted by this field. Every column but a jsonb one can be sorted. */
export const isSortable = (field: Field): boolean => field.dbConfig.type !== "jsonb";

/** The operators a list filter can apply to a column, as REST query parameters and MCP `where` conditions use them. */
export const FILTER_OPERATORS = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "contains", "has", "null"] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

const RANGE_TYPES = new Set<IDbColumnType>(["smallint", "integer", "float", "date", "timestamp", "timestamptz"]);

/**
 * The filter operators a field supports, in FILTER_OPERATORS order:
 *
 * - `eq` and `ne` on every column but a jsonb one; `ne` also matches empty (NULL) values.
 * - `gt`, `gte`, `lt` and `lte` on numbers and dates.
 * - `in` (one of a list of values) on every column but a boolean or jsonb one.
 * - `contains` (text, ignoring case) on text columns.
 * - `has` on a multi-select: its list includes every given option.
 * - `null` on nullable columns: true matches empty values, false the others.
 */
export const filterOperators = (field: Field): FilterOperator[] => {
  const { type, nullable } = field.dbConfig;
  const operators: FilterOperator[] = [];
  if (type === "jsonb") {
    if (field.inputOptions.type === "multi-select") operators.push("has");
  } else {
    operators.push("eq", "ne");
    if (RANGE_TYPES.has(type)) operators.push("gt", "gte", "lt", "lte");
    if (type !== "boolean") operators.push("in");
    if (TEXT_TYPES.has(type)) operators.push("contains");
  }
  if (nullable) operators.push("null");
  return operators;
};

/**
 * The operator a bare value stands for, as in `?stock=3` or `where: { stock: 3 }`: `eq`, or `has` for a multi-select.
 * Other jsonb columns have none, so they're filtered with an operator object only.
 */
export const defaultFilterOperator = (operators: readonly FilterOperator[]): FilterOperator | undefined =>
  operators.find((operator) => operator === "eq" || operator === "has");

/**
 * The operator and value that a bare filter value stands for, or undefined if the column has no default operator.
 * A bare `null` matches NULL in every nullable column: `eq: null` does that, so columns without `eq`, such as jsonb
 * columns, get `null: true` instead.
 */
export const bareFilter = (
  operators: readonly FilterOperator[],
  value: unknown,
): [FilterOperator, unknown] | undefined => {
  const shorthand = defaultFilterOperator(operators);
  if (value === null && shorthand !== "eq" && operators.includes("null")) return ["null", true];
  return shorthand ? [shorthand, value] : undefined;
};
