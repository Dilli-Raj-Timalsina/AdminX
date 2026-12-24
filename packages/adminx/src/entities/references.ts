import { TEXT_TYPES, isSearchable } from "./columns";
import type { IDbColumnType, IEntity, IEntityField } from "./types";

type Field = IEntityField<IDbColumnType>;

/** A field whose column holds the id of a record of another entity, or of its own. */
export type Reference = {
  field: Field;
  /** The entity it refers to. */
  target: IEntity;
  /** What the record is called where it's included: "author" for the column author_id. */
  name: string;
};

/** "author_id" → "author", "doctorId" → "doctor". Other names stay as they are. */
export const withoutId = (name: string): string => name.replace(/(.)_id$/, "$1").replace(/([a-z0-9])I[dD]$/, "$1");

/**
 * The entity's fields that refer to other entities, which are looked up in `entities`. A record is called what its
 * column is without `_id`, and gets `_record` added when a column has that name: `created_by` includes
 * `created_by_record`.
 */
export const referencesOf = (entity: IEntity, entities: readonly IEntity[]): Reference[] => {
  const taken = new Set(entity.fields.map((field) => field.dbConfig.columnName));
  return entity.fields.flatMap((field) => {
    const { columnName, references } = field.dbConfig;
    const target = references === undefined ? undefined : entities.find(({ key }) => key === references);
    if (!target) return [];
    let name = withoutId(columnName);
    while (taken.has(name)) name += "_record";
    taken.add(name);
    return [{ field, target, name }];
  });
};

/** The fields of these entities that refer to this one. */
export const referrersOf = (entity: IEntity, entities: readonly IEntity[]): Array<{ entity: IEntity; field: Field }> =>
  entities.flatMap((other) =>
    other.fields.filter((field) => field.dbConfig.references === entity.key).map((field) => ({ entity: other, field })),
  );

/** The columns that name a record when an entity doesn't say, the most telling first. Those in a list go together. */
const TITLE_COLUMNS = [["name"], ["title"], ["full_name"], ["first_name", "last_name"]];

/**
 * The fields that name a record, for people to tell it from the others: `display.titleFields`, or else the ones that
 * look like it. Empty when an entity has none, as one with only numbers and dates: its id has to do.
 */
export const titleFieldsOf = (entity: IEntity): Field[] => {
  const { titleFields = [] } = entity.display;
  const chosen = titleFields.flatMap(
    (name) => entity.fields.find(({ key, dbConfig }) => key === name || dbConfig.columnName === name) ?? [],
  );
  if (chosen.length) return chosen;

  // A code from a list, such as a status, is the same in many records.
  const texts = entity.fields.filter(
    ({ key, dbConfig, inputOptions }) =>
      TEXT_TYPES.has(dbConfig.type) && key !== "id" && !dbConfig.references && !inputOptions.selectOptions?.length,
  );
  for (const columns of TITLE_COLUMNS) {
    const found = columns.flatMap((column) => texts.find(({ dbConfig }) => dbConfig.columnName === column) ?? []);
    if (found.length === columns.length) return found;
  }
  return texts.slice(0, 1);
};

/** A record's name for people: the values of its title fields, or its id when it has none. */
export const titleOf = (entity: IEntity, record: Readonly<Record<string, unknown>>): string => {
  const values = titleFieldsOf(entity).flatMap(({ dbConfig, inputOptions }) => {
    const value = record[dbConfig.columnName];
    if (value === null || value === undefined || value === "") return [];
    return inputOptions.selectOptions?.find((option) => option.value === value)?.label ?? String(value);
  });
  if (values.length) return values.join(" ");
  const id = entity.fields.find(({ key }) => key === "id")?.dbConfig.columnName ?? "id";
  return String(record[id] ?? "");
};

/** The references whose records have a name: lists are sorted by it, and `search` looks in it. */
export const namedReferencesOf = (entity: IEntity, entities: readonly IEntity[]): Reference[] =>
  referencesOf(entity, entities).filter(({ target }) => titleFieldsOf(target).length > 0);

/**
 * What a list's `search` looks in: the text columns, the fields that name the record, and the names of the records it
 * refers to. Each comes with what to call it: its column, or for another record, what that's called.
 */
export const searchesOf = (entity: IEntity, entities: readonly IEntity[]): Array<{ name: string; field: Field }> => {
  const title = titleFieldsOf(entity);
  const own = entity.fields.filter((field) => isSearchable(field) || title.includes(field));
  return [
    ...own.map((field) => ({ name: field.dbConfig.columnName, field })),
    ...namedReferencesOf(entity, entities).map(({ name, field }) => ({ name, field })),
  ];
};

/** "posts, comments and likes" */
const listAnd = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/** What deleting a record of an entity does to the records of others that refer to it. */
const deletionOf = (entity: IEntity, entities: readonly IEntity[]) => {
  const [deleted, refusing, emptied] = [new Set<IEntity>(), new Set<IEntity>(), new Set<IEntity>()];
  let isIndirect = false;
  const visit = (current: IEntity) => {
    for (const { entity: other, field } of referrersOf(current, entities)) {
      const { onDelete = "restrict" } = field.dbConfig;
      if (onDelete === "restrict") {
        refusing.add(other);
        isIndirect ||= current !== entity;
      } else if (onDelete === "set-null") emptied.add(other);
      else if (!deleted.has(other)) {
        deleted.add(other);
        visit(other); // What refers to those can go too, or keep them from being deleted.
      }
    }
  };
  visit(entity);
  return { deleted, refusing, emptied, isIndirect };
};

/** Whether records of other entities can keep one of this entity from being deleted. */
export const canRefuseDeletion = (entity: IEntity, entities: readonly IEntity[]): boolean =>
  deletionOf(entity, entities).refusing.size > 0;

/**
 * What deleting a record of this entity does to the records that refer to it, in sentences for people and AI agents.
 * Empty when no entity refers to it.
 */
export const describeDeletion = (entity: IEntity, entities: readonly IEntity[]): string[] => {
  const { deleted, refusing, emptied, isIndirect } = deletionOf(entity, entities);
  const names = (found: Set<IEntity>) =>
    listAnd([...found].map((other) => `${other === entity ? "other " : ""}${other.display.pluralName.toLowerCase()}`));
  const orToThose = isIndirect ? ", or to a record that's deleted with it" : "";
  return [
    ...(refusing.size ? [`It can't be deleted while ${names(refusing)} refer to it${orToThose}.`] : []),
    ...(deleted.size ? [`The ${names(deleted)} that belong to it are deleted too.`] : []),
    ...(emptied.size ? [`The ${names(emptied)} that refer to it stay, without it.`] : []),
  ];
};
