import { withoutId } from "./references";
import type { EntityDefinition, FieldDefinition, IDbColumnType, IEntity } from "./types";

type Field = IEntity["fields"][number];
type InputType = Field["inputOptions"]["type"];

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

/** "isActive" → "is_active", "BlogPosts" → "blog_posts". Names that are already snake_case are kept. */
export const toSnakeCase = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();

const ACRONYMS = new Set(["id", "url", "uuid", "ip", "api", "sku", "isbn", "json", "html", "sql"]);

/** "publishedOn" → "Published on", "author_id" → "Author ID": a key in words, for labels and display names. */
export const toLabel = (name: string): string => {
  const words = toSnakeCase(name)
    .split("_")
    .filter(Boolean)
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word));
  const text = words.join(" ") || name;
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** "Categories" → "Category", "Books" → "Book". A guess: set `display.singularName` when it's wrong. */
const singular = (plural: string): string => {
  if (/ies$/i.test(plural)) return `${plural.slice(0, -3)}y`;
  if (/(ss|us)$/i.test(plural)) return plural;
  if (/(x|ch|sh|ss)es$/i.test(plural)) return plural.slice(0, -2);
  if (/s$/i.test(plural)) return plural.slice(0, -1);
  return plural;
};

/**
 * The inputs that edit each column type, the default first. Each one sends what the API accepts for the column: a
 * `select` sends one of its option values, so it needs a text column, and a `multi-select` sends a list of them, so it
 * needs `jsonb`. The admin panel's designer offers only these. A field that refers to another entity can be a `select`
 * whatever its type is: the choices are that entity's records, and it sends the id of one.
 */
export const COLUMN_INPUT_TYPES: Readonly<Record<IDbColumnType, readonly InputType[]>> = {
  boolean: ["checkbox"],
  char: ["text", "select"],
  varchar: ["text", "select"],
  text: ["textarea", "select"],
  smallint: ["number"],
  integer: ["number"],
  float: ["number"],
  date: ["date"],
  timestamp: ["date"],
  timestamptz: ["date"],
  jsonb: ["json", "multi-select"],
  uuid: ["uuid"],
};

/** The input that edits a column type, when the definition doesn't name one. */
const defaultInputType = (field: FieldDefinition): InputType => {
  if (field.dbConfig.references !== undefined) return "select";
  const inputTypes = COLUMN_INPUT_TYPES[field.dbConfig.type];
  if (field.inputOptions?.selectOptions?.length) {
    const choice = inputTypes.find((type) => type === "select" || type === "multi-select");
    if (choice) return choice;
  }
  return inputTypes[0];
};

const ID_FIELD: FieldDefinition = { key: "id", dbConfig: { type: "uuid" } };

/** Postgres generates uuid and integer primary keys, so their inputs are read-only unless the definition says not. */
const GENERATED_ID_TYPES = new Set<IDbColumnType>(["uuid", "integer", "smallint"]);

/** A field with its defaults filled in: the column name, the input type and the label. */
export const resolveField = (field: FieldDefinition): Field => {
  const isGeneratedId = field.key === "id" && GENERATED_ID_TYPES.has(field.dbConfig.type);
  const { references, unique, indexed } = field.dbConfig;
  const isReference = references !== undefined;
  return {
    ...field,
    dbConfig: {
      ...field.dbConfig,
      columnName: field.dbConfig.columnName ?? toSnakeCase(field.key),
      // Lists are filtered by it, and each time the other record is deleted, Postgres looks for the rows that refer to it.
      ...(isReference && !unique && indexed === undefined && { indexed: true }),
    },
    inputOptions: {
      ...field.inputOptions,
      type: field.inputOptions?.type ?? defaultInputType(field),
      // The input shows the other record's name, so it's an "Author" and not an "Author ID".
      label: field.inputOptions?.label ?? toLabel(isReference ? withoutId(field.key) : field.key),
      ...(isGeneratedId && field.inputOptions?.readOnly === undefined && { readOnly: true }),
    },
  } as Field;
};

/**
 * Turn a definition into a complete entity: fill in the defaults described on `EntityDefinition`, and expand
 * `dbConfig.timestamps` into a created_at and an updated_at field. The REST API, the API docs, the MCP tools and the
 * admin panel all work from the result. Resolving an entity that is already resolved returns an equal entity.
 *
 * It fills in and doesn't check: `defineEntity` and `findEntityProblems` do that.
 */
export const resolveEntity = ({ $schema, relations, ...definition }: EntityDefinition): IEntity => {
  const tableName = definition.dbConfig?.tableName ?? toSnakeCase(definition.key);
  const pluralName = definition.display?.pluralName ?? toLabel(definition.key);
  const definedFields = definition.fields.some((field) => field.key === "id")
    ? definition.fields
    : [ID_FIELD, ...definition.fields];
  const fields = definedFields.map(resolveField);

  if (definition.dbConfig?.timestamps) {
    for (const added of timestampFields()) {
      // They're there already when an entity is resolved twice.
      if (!fields.some((field) => field.dbConfig.columnName === added.dbConfig.columnName)) fields.push(added);
    }
  }

  const { indexes, ...dbConfig } = definition.dbConfig ?? {};
  return {
    ...definition,
    dbConfig: {
      ...dbConfig,
      tableName,
      ...(indexes && { indexes: indexes.map((index) => ({ ...index, unique: index.unique ?? false })) }),
    },
    display: {
      ...definition.display,
      pluralName,
      singularName: definition.display?.singularName ?? singular(pluralName),
    },
    fields,
  };
};
