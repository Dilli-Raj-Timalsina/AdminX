import type { IDbColumnType, IEntityField } from "./types";

type Field = IEntityField<IDbColumnType>;

const TEXT_TYPES = new Set<IDbColumnType>(["char", "varchar", "text"]);

/** Whether a list's `search` looks in this field. It looks in the text columns. */
export const isSearchable = (field: Field): boolean => TEXT_TYPES.has(field.dbConfig.type);

/** Whether a list can be sorted by this field. Every column but a jsonb one can be sorted. */
export const isSortable = (field: Field): boolean => field.dbConfig.type !== "jsonb";
