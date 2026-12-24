import { type IEntity, defineEntity } from "@/entities";

/** An entity that exercises most column types and field options. */
export const ProductEntity: IEntity = {
  key: "products",
  dbConfig: {
    tableName: "products",
    indexes: [{ fields: ["sku", "warehouse"], unique: true }],
  },
  display: { singularName: "Product", pluralName: "Products" },
  fields: [
    {
      key: "id",
      dbConfig: { columnName: "id", type: "uuid", unique: true, indexed: true },
      inputOptions: { type: "text", label: "ID", readOnly: true },
    },
    {
      key: "name",
      dbConfig: { columnName: "name", type: "varchar" },
      inputOptions: { type: "text", label: "Name", required: true },
      saveOptions: {
        trim: true,
        validate: (value) => (value.length < 3 ? { error: "Name too short" } : undefined),
      },
    },
    {
      key: "sku",
      dbConfig: { columnName: "sku", type: "varchar", indexed: true },
      inputOptions: { type: "text", label: "SKU" },
    },
    {
      key: "warehouse",
      dbConfig: { columnName: "warehouse", type: "char" },
      inputOptions: { type: "text", label: "Warehouse" },
    },
    {
      key: "status",
      dbConfig: { columnName: "status", type: "varchar" },
      inputOptions: {
        type: "select",
        label: "Status",
        selectOptions: [
          { label: "Draft", value: "draft" },
          { label: "Live", value: "live" },
        ],
      },
    },
    {
      key: "stock",
      dbConfig: { columnName: "stock", type: "integer" },
      inputOptions: { type: "number", label: "Stock" },
    },
    {
      key: "price",
      dbConfig: { columnName: "price", type: "float", nullable: true },
      inputOptions: { type: "number", label: "Price" },
    },
    {
      key: "isActive",
      dbConfig: { columnName: "is_active", type: "boolean" },
      inputOptions: { type: "checkbox", label: "Active" },
    },
    {
      key: "metadata",
      dbConfig: { columnName: "metadata", type: "jsonb", nullable: true },
      inputOptions: { type: "json", label: "Metadata" },
    },
    {
      key: "launchedAt",
      dbConfig: { columnName: "launched_at", type: "timestamptz", nullable: true },
      inputOptions: { type: "date", label: "Launched at" },
    },
  ],
};

export const validProduct = {
  name: "Desk",
  sku: "D-1",
  warehouse: "A",
  status: "draft",
  stock: 3,
  is_active: true,
};

/**
 * An entity with a column of every `dbConfig.type`, a select, a multi-select, nullable columns and timestamps, so a
 * test can reach every filter operator, aggregate function and date bucket on one table.
 */
export const EveryTypeEntity = defineEntity({
  key: "everyTypes",
  dbConfig: { timestamps: true },
  fields: [
    { key: "label", dbConfig: { type: "varchar" }, inputOptions: { required: true }, saveOptions: { trim: true } },
    { key: "initial", dbConfig: { type: "char", nullable: true } },
    { key: "notes", dbConfig: { type: "text", nullable: true } },
    {
      key: "status",
      dbConfig: { type: "varchar" },
      inputOptions: {
        selectOptions: [
          { label: "Draft", value: "draft" },
          { label: "Live", value: "live" },
        ],
      },
    },
    {
      key: "tags",
      dbConfig: { type: "jsonb", nullable: true },
      inputOptions: {
        selectOptions: [
          { label: "New", value: "new" },
          { label: "Sale", value: "sale" },
        ],
      },
    },
    { key: "rank", dbConfig: { type: "smallint" } },
    { key: "quantity", dbConfig: { type: "integer", nullable: true } },
    { key: "price", dbConfig: { type: "float" } },
    { key: "isActive", dbConfig: { type: "boolean" } },
    { key: "dueOn", dbConfig: { type: "date", nullable: true } },
    { key: "startsAt", dbConfig: { type: "timestamp", nullable: true } },
    { key: "happenedAt", dbConfig: { type: "timestamptz" } },
    { key: "details", dbConfig: { type: "jsonb", nullable: true } },
    { key: "ownerId", dbConfig: { type: "uuid", nullable: true } },
    { key: "parentId", dbConfig: { type: "uuid", nullable: true, references: "everyTypes" } },
  ],
});

/** An entity with every rule that a definition can hold as data. */
export const SignupEntity = defineEntity({
  key: "signups",
  fields: [
    { key: "name", dbConfig: { type: "varchar" }, saveOptions: { trim: true, minLength: 2, maxLength: 40 } },
    { key: "email", dbConfig: { type: "varchar" }, saveOptions: { format: "email" } },
    { key: "website", dbConfig: { type: "text", nullable: true }, saveOptions: { format: "url" } },
    { key: "seats", dbConfig: { type: "smallint" }, saveOptions: { min: 2, max: 8 } },
    {
      key: "code",
      dbConfig: { type: "varchar", nullable: true },
      saveOptions: { pattern: "^(AB|CD)-\\d+$", patternMessage: "Use a code like AB-12" },
    },
  ],
});

/** An entity whose primary key is text that clients choose, so ids from requests reach queries as values. */
export const CodeEntity = defineEntity({
  key: "codes",
  fields: [
    { key: "id", dbConfig: { type: "varchar" } },
    { key: "meaning", dbConfig: { type: "text" } },
  ],
});

/** An entity whose name takes two fields, and that refers to itself and to an entity with a text id. Needs CodeEntity. */
export const PersonEntity = defineEntity({
  key: "people",
  display: { singularName: "Person" },
  fields: [
    { key: "firstName", dbConfig: { type: "varchar" } },
    { key: "lastName", dbConfig: { type: "varchar", nullable: true } },
    { key: "managerId", dbConfig: { type: "uuid", nullable: true, references: "people", onDelete: "set-null" } },
    { key: "badge", dbConfig: { type: "varchar", nullable: true, unique: true, references: "codes" } },
  ],
});

/** An entity with a generated integer primary key and no text column, so it has no `search`. */
export const CounterEntity = defineEntity({
  key: "counters",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "hits", dbConfig: { type: "smallint" } },
  ],
});
