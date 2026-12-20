import type { IEntity } from "@adminx/entities";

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
  relations: [],
};

export const validProduct = {
  name: "Desk",
  sku: "D-1",
  warehouse: "A",
  status: "draft",
  stock: 3,
  is_active: true,
};
