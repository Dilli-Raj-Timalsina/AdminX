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
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();

const ACRONYMS = new Set(["id", "url", "uuid", "ip", "api", "sku", "isbn", "json", "html", "sql"]);

/** "publishedOn" → "Published on", "author_id" → "Author ID": a key in words, for labels and display names. */
export const toLabel = (name: string): string => {
  const words = toSnakeCase(name)
    .split("_")
    .filter(Boolean)
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word));
  const text = words.join(" ");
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

/** The input that edits a column type, when the definition doesn't name one. */
const DEFAULT_INPUT_TYPES: Record<IDbColumnType, InputType> = {
  boolean: "checkbox",
  char: "text",
  varchar: "text",
  text: "textarea",
  smallint: "number",
  integer: "number",
  float: "number",
  date: "date",
  timestamp: "date",
  timestamptz: "date",
  jsonb: "json",
  uuid: "uuid",
};

/**
 * The inputs that can edit each column type, the default first. A `select` stores one option's value, so it needs a
 * text column, and a `multi-select` stores a list of them, so it needs `jsonb`. The admin panel's entity designer
 * offers only these, so it can't generate a field whose form, validation and column disagree.
 */
export const INPUT_TYPES_BY_DB_TYPE: Readonly<Record<IDbColumnType, readonly InputType[]>> = {
  boolean: ["checkbox"],
  char: ["text", "select"],
  varchar: ["text", "textarea", "select"],
  text: ["textarea", "text", "select"],
  smallint: ["number"],
  integer: ["number"],
  float: ["number"],
  date: ["date"],
  timestamp: ["date"],
  timestamptz: ["date"],
  jsonb: ["json", "multi-select"],
  uuid: ["uuid"],
};

/** Whether `inputType` can edit a column of `dbType` (see INPUT_TYPES_BY_DB_TYPE). */
export const isInputTypeAllowed = (dbType: IDbColumnType, inputType: InputType): boolean =>
  INPUT_TYPES_BY_DB_TYPE[dbType]?.includes(inputType) ?? false;

const defaultInputType = (field: FieldDefinition): InputType => {
  const { type } = field.dbConfig;
  if (field.inputOptions?.selectOptions?.length) {
    if (type === "jsonb") return "multi-select";
    if (type === "varchar" || type === "char" || type === "text") return "select";
  }
  return DEFAULT_INPUT_TYPES[type];
};

const ID_FIELD: FieldDefinition = { key: "id", dbConfig: { type: "uuid" } };

/** Postgres generates uuid and integer primary keys, so their inputs are read-only unless the definition says not. */
const GENERATED_ID_TYPES = new Set<IDbColumnType>(["uuid", "integer", "smallint"]);

const resolveField = (field: FieldDefinition): Field => {
  const isGeneratedId = field.key === "id" && GENERATED_ID_TYPES.has(field.dbConfig.type);
  return {
    ...field,
    dbConfig: { ...field.dbConfig, columnName: field.dbConfig.columnName ?? toSnakeCase(field.key) },
    inputOptions: {
      ...field.inputOptions,
      type: field.inputOptions?.type ?? defaultInputType(field),
      label: field.inputOptions?.label ?? toLabel(field.key),
      ...(isGeneratedId && field.inputOptions?.readOnly === undefined && { readOnly: true }),
    },
  } as Field;
};

/**
 * Turn a definition into a complete entity: fill in the defaults described on `EntityDefinition`, and expand
 * `dbConfig.timestamps` into a created_at and an updated_at field. The REST API, the API docs, the MCP tools and the
 * admin panel all work from the result. Resolving an entity that is already resolved returns an equal entity.
 */
export const resolveEntity = (definition: EntityDefinition | IEntity): IEntity => {
  const tableName = definition.dbConfig?.tableName ?? toSnakeCase(definition.key);
  const pluralName = definition.display?.pluralName ?? toLabel(definition.key);
  const definedFields = definition.fields.some((field) => field.key === "id")
    ? definition.fields
    : [ID_FIELD, ...definition.fields];
  const fields = definedFields.map(resolveField);

  if (definition.dbConfig?.timestamps) {
    for (const added of timestampFields()) {
      const existing = fields.find((field) => field.dbConfig.columnName === added.dbConfig.columnName);
      // Already added, when an entity is resolved twice.
      if (existing?.dbConfig.autoTimestamp === added.dbConfig.autoTimestamp) continue;
      if (existing) {
        throw new Error(
          `Entity "${definition.key}" sets dbConfig.timestamps and also defines a "${added.dbConfig.columnName}" field. Remove one of them.`,
        );
      }
      fields.push(added);
    }
  }

  return {
    ...definition,
    dbConfig: { ...definition.dbConfig, tableName },
    display: {
      ...definition.display,
      pluralName,
      singularName: definition.display?.singularName ?? singular(pluralName),
    },
    fields,
    relations: definition.relations ?? [],
  };
};

/**
 * Define an entity: a Postgres table, with REST endpoints, API docs, MCP tools and admin pages for it. Returns the
 * complete entity, with the defaults filled in.
 *
 * @example
 * export const products = defineEntity({
 *   key: "products",
 *   dbConfig: { timestamps: true },
 *   fields: [
 *     { key: "name", dbConfig: { type: "varchar", unique: true }, inputOptions: { required: true } },
 *     { key: "price", dbConfig: { type: "float" } },
 *   ],
 * });
 */
export const defineEntity = (definition: EntityDefinition): IEntity => resolveEntity(definition);