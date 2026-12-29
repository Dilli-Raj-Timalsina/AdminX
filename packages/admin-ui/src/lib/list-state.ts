import type { PaginationState, SortingState } from "@tanstack/react-table";
import {
  type FilterOperator,
  type IEntity,
  INTEGER_RANGES,
  filterOperators,
  isSortable,
  namedReferencesOf,
  searchesOf,
} from "adminxjs/entities";
import { z } from "zod";

import type { Filters } from "@/lib/api";
import type { EntityField } from "@/lib/entity-form";
import { MAX_SORT_COLUMNS } from "@/lib/records";

/** The page sizes on offer. The API accepts up to 100. */
export const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_PAGE_SIZE = 25;
/** The API takes this much text to search for, and this many values in one filter. */
export const MAX_SEARCH_LENGTH = 200;
const MAX_FILTER_VALUES = 100;

/**
 * Which records a list shows, and in what order. The page's URL holds it, named and written as the list endpoint takes
 * it, such as `?page=3&sort=-created_at&search=ada&price[lte]=20`. What has its usual value is left out.
 */
export type ListState = { pagination: PaginationState; sorting: SortingState; search: string; filters: Filters };

/** Names the list endpoint keeps for itself. */
const RESERVED = new Set(["page", "pageSize", "sort", "search", "include"]);

/** The fields that a list can be filtered by. */
export const filterable = (entity: IEntity) =>
  entity.fields.filter((field) => filterOperators(field).length > 0 && !RESERVED.has(field.dbConfig.columnName));

const isDate = (text: string) => z.iso.date().safeParse(text).success;
const isTime = (text: string) => isDate(text) || z.iso.datetime({ local: true, offset: true }).safeParse(text).success;

/** Whether the API takes a value in a filter. It answers anything else with an error, and no rows. */
const isFilterValue = (field: EntityField, operator: FilterOperator, value: string): boolean => {
  const { type } = field.dbConfig;
  if (operator === "null" || type === "boolean") return value === "true" || value === "false";
  if (operator === "has") return !!field.inputOptions.selectOptions?.some((option) => String(option.value) === value);
  if (operator === "contains" && value.length > MAX_SEARCH_LENGTH) return false;
  const range = INTEGER_RANGES[type];
  if (range) return /^-?\d+$/.test(value) && Number(value) >= range[0] && Number(value) <= range[1];
  if (type === "float") return value.trim() !== "" && Number.isFinite(Number(value));
  if (type === "uuid") return z.guid().safeParse(value).success;
  if (type === "date") return isDate(value);
  if (type === "timestamp" || type === "timestamptz") return isTime(value);
  return !value.includes("\0");
};

const readFilters = (entity: IEntity, query: URLSearchParams): Filters => {
  const filters: Filters = {};
  for (const field of filterable(entity)) {
    for (const operator of filterOperators(field)) {
      const key = `${field.dbConfig.columnName}[${operator}]`;
      const given = query.getAll(key);
      const isList = operator === "in" || operator === "has";
      // As in the API, a list is one value with commas in it, or the same parameter more than once.
      const values = isList ? (given.length === 1 ? given[0].split(",") : given) : given.slice(0, 1);
      const taken = values.filter((value) => value && isFilterValue(field, operator, value));
      if (taken.length) filters[key] = taken.slice(0, MAX_FILTER_VALUES);
    }
  }
  return filters;
};

const readSorting = (entity: IEntity, entities: readonly IEntity[], sort: string): SortingState => {
  const references = namedReferencesOf(entity, entities);
  const sorting: SortingState = [];
  for (const key of sort.split(",")) {
    const desc = key.startsWith("-");
    const name = desc ? key.slice(1) : key;
    const field =
      references.find((reference) => reference.name === name)?.field ??
      entity.fields.find((candidate) => candidate.dbConfig.columnName === name && isSortable(candidate));
    const id = field?.dbConfig.columnName;
    if (id && !sorting.some((column) => column.id === id)) sorting.push({ id, desc });
  }
  return sorting.slice(0, MAX_SORT_COLUMNS);
};

/** A sort as the API takes it. A column that refers to a record shows its name, so it's sorted by that name too. */
export const sortParam = (entity: IEntity, entities: readonly IEntity[], sorting: SortingState): string => {
  const references = namedReferencesOf(entity, entities);
  const nameOf = (id: string) => references.find(({ field }) => field.dbConfig.columnName === id)?.name ?? id;
  return sorting.map(({ id, desc }) => `${desc ? "-" : ""}${nameOf(id)}`).join(",");
};

/** The state in a query string. People edit and cut links, so what the list can't show is left out. */
export const readListState = (entity: IEntity, entities: readonly IEntity[], text: string): ListState => {
  const query = new URLSearchParams(text);
  const page = Number(query.get("page"));
  const pageSize = Number(query.get("pageSize"));
  const search = searchesOf(entity, entities).length ? (query.get("search") ?? "") : "";
  return {
    pagination: {
      pageIndex: Number.isSafeInteger(page) && page > 1 ? page - 1 : 0,
      pageSize: PAGE_SIZES.includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE,
    },
    sorting: readSorting(entity, entities, query.get("sort") ?? ""),
    search: search.replaceAll("\0", "").trim().slice(0, MAX_SEARCH_LENGTH).trimEnd(),
    filters: readFilters(entity, query),
  };
};

/** The query string that holds a state, without its question mark. Empty for a list as it first opens. */
export const listQuery = (entity: IEntity, entities: readonly IEntity[], state: ListState): string => {
  const { pageIndex, pageSize } = state.pagination;
  const query = new URLSearchParams();
  if (pageIndex > 0) query.set("page", String(pageIndex + 1));
  if (pageSize !== DEFAULT_PAGE_SIZE) query.set("pageSize", String(pageSize));
  if (state.sorting.length) query.set("sort", sortParam(entity, entities, state.sorting));
  if (state.search) query.set("search", state.search);
  for (const [key, values] of Object.entries(state.filters)) {
    for (const value of values) query.append(key, value);
  }
  return query.toString();
};
