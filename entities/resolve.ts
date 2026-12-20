import type { IEntity } from "./types";

type Field = IEntity["fields"][number];

const timestampField = (key: string, columnName: string, label: string, autoTimestamp: "create" | "update"): Field => ({
  key,
  dbConfig: { columnName, type: "timestamptz", autoTimestamp },
  inputOptions: { type: "date", label, readOnly: true },
});

/** The fields that `dbConfig.timestamps` adds, as new objects each time. */
export const timestampFields = (): Field[] => [
  timestampField("createdAt", "created_at", "Created at", "create"),
  timestampField("updatedAt", "updated_at", "Updated at", "update"),
];

/**
 * Expand an entity's shorthand options into plain fields, so the API and the admin panel work from the same
 * list of columns. `dbConfig.timestamps` becomes a created_at and an updated_at field.
 */
export const resolveEntity = (entity: IEntity): IEntity => {
  if (!entity.dbConfig.timestamps) return entity;

  const added = timestampFields();
  const columns = new Set(entity.fields.map((field) => field.dbConfig.columnName));
  for (const field of added) {
    if (columns.has(field.dbConfig.columnName)) {
      throw new Error(
        `Entity "${entity.key}" sets dbConfig.timestamps and also defines a "${field.dbConfig.columnName}" field. Remove one of them.`,
      );
    }
  }
  return { ...entity, fields: [...entity.fields, ...added] };
};
