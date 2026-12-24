import { type IEntity, isSortable, namedReferencesOf, referencesOf, titleFieldsOf, titleOf } from "adminxjs/entities";

import type { EntityField } from "@/lib/entity-form";
import { formatValue } from "@/lib/format-value";

/** A record as the API returns it: its values by column name, and the records that `include` put into it. */
export type Row = Record<string, any>;

/** The API sorts by at most five columns. */
export const MAX_SORT_COLUMNS = 5;

/** How many values tell a record from others with the same name. */
const MAX_VALUES = 3;

/** "a user", "an order" */
export const withArticle = (name: string): string => `${/^[aeio]/i.test(name) ? "an" : "a"} ${name}`;

/** A record's id as text. It's in the column of the field with the key "id", which can have another name. */
export const idOf = (entity: IEntity, row: Row): string => {
  const column = entity.fields.find(({ key }) => key === "id")?.dbConfig.columnName ?? "id";
  return String(row[column] ?? "");
};

/** Whether people can recognize a record by a value, unlike by an id, by JSON or by when it was saved. */
const isTelling = ({ key, dbConfig, inputOptions }: EntityField) =>
  key !== "id" &&
  !dbConfig.autoTimestamp &&
  !dbConfig.references &&
  !inputOptions.hidden &&
  dbConfig.type !== "jsonb" &&
  dbConfig.type !== "boolean";

/**
 * A few of a record's values besides its name: those that are unique, then the names of the records that were read with
 * it, then others. A search finds records by those names too, so they show why one was found.
 */
const valuesOf = (entity: IEntity, row: Row, entities: readonly IEntity[]): string => {
  const title = titleFieldsOf(entity);
  const references = namedReferencesOf(entity, entities);
  const values = entity.fields.flatMap((field) => {
    const { columnName, unique } = field.dbConfig;
    const reference = references.find((candidate) => candidate.field === field);
    const included = reference && row[reference.name];
    const text = included
      ? titleOf(reference.target, included)
      : isTelling(field) && !title.includes(field)
        ? formatValue(field, row[columnName])
        : "";
    return text ? [{ text, rank: unique ? 0 : included ? 1 : 2 }] : [];
  });
  return values
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_VALUES)
    .map(({ text }) => text)
    .join(" · ");
};

/** What stands for a record: its name, or a few of its values when nothing names it, or else its id. */
export const labelOf = (entity: IEntity, row: Row, entities: readonly IEntity[] = []): string =>
  titleFieldsOf(entity).length ? titleOf(entity, row) : valuesOf(entity, row, entities) || idOf(entity, row);

/** What to show below a record's label, to tell it from others with the same one. */
export const describeRow = (entity: IEntity, row: Row, entities: readonly IEntity[] = []): string => {
  const values = valuesOf(entity, row, entities);
  if (titleFieldsOf(entity).length) return values;
  return values ? idOf(entity, row) : "";
};

/** What to call a record in a sentence: its name, or "this order" when nothing names it. */
export const nameOf = (entity: IEntity, row: Row): string =>
  titleFieldsOf(entity).length ? titleOf(entity, row) : `this ${entity.display.singularName.toLowerCase()}`;

/** The `sort` to look for a record in: by name, or the latest first when nothing names them. */
export const defaultSort = (entity: IEntity): string | undefined => {
  const names = titleFieldsOf(entity).filter(isSortable).slice(0, MAX_SORT_COLUMNS);
  if (names.length) return names.map(({ dbConfig }) => dbConfig.columnName).join(",");
  const created = entity.fields.find(({ dbConfig }) => dbConfig.autoTimestamp === "create");
  return created && `-${created.dbConfig.columnName}`;
};

/** The `include` that reads every record that an entity's records refer to. */
export const includeAllOf = (entity: IEntity, entities: readonly IEntity[]): string | undefined =>
  referencesOf(entity, entities)
    .map(({ name }) => name)
    .join(",") || undefined;

/** The same for those with a name only. */
export const includeOf = (entity: IEntity, entities: readonly IEntity[]): string | undefined =>
  namedReferencesOf(entity, entities)
    .map(({ name }) => name)
    .join(",") || undefined;
