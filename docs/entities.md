# Entity definitions

An entity describes one table: its columns, how each column is validated, and how it appears in the admin panel. AdminX generates the table, the API and the admin pages from it.

- [Where entities live](#where-entities-live)
- [Entity options](#entity-options)
- [Field options](#field-options)
- [Column types](#column-types)
- [Primary keys](#primary-keys)
- [Timestamps](#timestamps)
- [Validation rules](#validation-rules)
- [Indexes](#indexes)
- [Relations](#relations)
- [Changing an entity](#changing-an-entity)
- [Full example](#full-example)

## Where entities live

Entities live in the [`entities/`](../entities/) workspace package. The API and the admin panel both import it, so each entity is defined once.

| File | Purpose |
| --- | --- |
| `entities/*-entity.ts` | One file per entity. Drives the tables, validation, routes, API docs, MCP tools and admin pages. |
| `entities/index.ts` | Registers the entities in `entityList`. |
| `entities/types.ts` | The `IEntity` type. |

To add an entity:

1. Create a file such as `entities/product-entity.ts` that exports an `IEntity` (see the [full example](#full-example)).
2. Add it to `entityList` in `entities/index.ts`.
3. Restart the backend, or let `pnpm dev` restart it when you save. The backend creates the table at startup and serves `/api/<tableName>`, and the admin panel lists the entity in its sidebar.

## Entity options

```ts
interface IEntity {
  key: string;
  dbConfig: {
    tableName: string;
    indexes?: Array<{ fields: string[]; unique: boolean }>;
  };
  display: { singularName: string; pluralName: string; description?: string };
  fields: IEntityField[];
  relations: IEntityRelations;
}
```

| Option | Description |
| --- | --- |
| `key` | Unique identifier for the entity. |
| `dbConfig.tableName` | The Postgres table name. It's also the URL segment: `/api/<tableName>` and `/admin/<tableName>/list`. |
| `dbConfig.indexes` | Composite indexes. See [Indexes](#indexes). |
| `dbConfig.timestamps` | Adds `created_at` and `updated_at` columns that the database fills in. See [Timestamps](#timestamps). |
| `display.singularName`, `display.pluralName` | Labels in the admin panel, such as "Create User" and "Users". |
| `display.description` | Shown in the entity viewer. |
| `fields` | The columns. See [Field options](#field-options). |
| `relations` | Declared links to other entities. Not created yet; see [Relations](#relations). |

Table and column names must be plain identifiers: letters, digits and underscores, not starting with a digit, and at most 63 characters. The backend refuses to start, with a message naming the problem, if a name is invalid, two entities share a table name, two fields share a column name, or an entity has no `id` field.

## Field options

| Option | Description |
| --- | --- |
| `key` | The field's identifier. The field with key `id` is the primary key. |
| `dbConfig.columnName` | The column name in Postgres, and the property name in API requests and responses. |
| `dbConfig.type` | The column type. See [Column types](#column-types). |
| `dbConfig.nullable` | Allows `NULL`: the property may be omitted or sent as `null`. Without it, the column is `NOT NULL`. |
| `dbConfig.unique` | Adds a `UNIQUE` constraint. Duplicates are rejected with 409. |
| `dbConfig.indexed` | Creates an index on the column. |
| `dbConfig.autoTimestamp` | `"create"` or `"update"`: the database fills the column with the current time, and clients can't set it. See [Timestamps](#timestamps). |
| `inputOptions.type` | The admin panel input: `text`, `textarea`, `checkbox`, `select`, `number`, `date`, `json`, `uuid` or `multi-select`. |
| `inputOptions.label` | The label in forms and table headers, also used in validation messages. |
| `inputOptions.placeholder`, `inputOptions.helpText` | Hints shown in forms. |
| `inputOptions.required` | Rejects empty strings. See [Validation rules](#validation-rules). |
| `inputOptions.readOnly` | Shown but not editable in the admin panel. Use it for generated ids. |
| `inputOptions.hidden` | Left out of admin forms. |
| `inputOptions.selectOptions` | `{ label, value }` choices for a `select` or `multi-select` input. The API accepts only these values, and admin tables show their labels. |
| `saveOptions.trim` | Trims string input before it's validated. |
| `saveOptions.validate` | `(value) => ({ error: "message" })` or `undefined`. A returned error rejects the request with 400. It runs in the API and, before a form is sent, in the admin panel, so it must not depend on server-only code. |
| `saveOptions.transform` | `(value) => newValue`. Runs on the server after validation, before the value is saved. |
| `displayOptions.format` | `(value) => display`. Formats the value in admin tables. |

The admin panel's create form and edit dialog show an input for each field, chosen by `inputOptions.type`, and check each value against the column type, `required`, `nullable` and `saveOptions.validate` before sending it. An empty input becomes `null` in a nullable column. The edit dialog shows read-only fields too, and sends only the fields that changed. When the API rejects a value, such as a duplicate, its message appears on that input.

## Column types

| `dbConfig.type` | Postgres type | Accepted in a JSON body | Accepted as a filter | Usual input |
| --- | --- | --- | --- | --- |
| `boolean` | `BOOLEAN` | `true` or `false` | `true` or `false` | `checkbox` |
| `char` | `CHAR(1)` | string of at most 1 character | text | `text` |
| `varchar` | `VARCHAR(255)` | string of at most 255 characters | text | `text` |
| `text` | `TEXT` | string | text | `textarea` |
| `smallint` | `SMALLINT` | integer from -32,768 to 32,767 | integer | `number` |
| `integer` | `INTEGER` | integer from -2,147,483,648 to 2,147,483,647 | integer | `number` |
| `float` | `DOUBLE PRECISION` | number | number | `number` |
| `date` | `DATE` | date string, such as `2025-01-31` | date string | `date` |
| `timestamp` | `TIMESTAMP` | date-time string | date-time string | `date` |
| `timestamptz` | `TIMESTAMPTZ` | date-time string, such as `2025-01-31T09:30:00Z` | date-time string | `date` |
| `jsonb` | `JSONB` | any JSON value | a [multi-select](#multi-select)'s options; otherwise only `null` | `json`, or `multi-select` |
| `uuid` | `UUID` | UUID string | UUID | `uuid` |

[Filters](api.md#filters) lists the operators each type takes, such as `gte` for numbers and dates and `contains` for text.

Numbers must be JSON numbers, not strings: `{ "price": 120 }`, not `{ "price": "120" }`. Date strings must be parseable by JavaScript's `Date.parse`. A `date` column is returned as `YYYY-MM-DD` text, the same calendar day in every time zone.

`saveOptions.validate` and `saveOptions.transform` get a `jsonb` value as parsed JSON, such as an array, not as text. Postgres doesn't keep the order of an object's keys in `jsonb`.

Lists can be [sorted](api.md#listing) by every column except `jsonb` ones, and their search looks in the `char`, `varchar` and `text` columns.

On a `char`, `varchar` or `text` column with a `select` input, the API accepts only the `value`s listed in `selectOptions`.

### Multi-select

A `multi-select` input stores any number of `selectOptions` values, as a JSON array in a `jsonb` column:

```ts
{
  key: "formats",
  dbConfig: { columnName: "formats", type: "jsonb" },
  inputOptions: {
    type: "multi-select",
    label: "Formats",
    selectOptions: [
      { label: "Hardcover", value: "hardcover" },
      { label: "E-book", value: "ebook" },
    ],
  },
},
```

The API accepts an array of the listed values, such as `["ebook", "hardcover"]`, keeps each value once, and returns the array. An empty array is allowed unless the field has `inputOptions.required`. The admin panel shows a checkbox per option. The backend refuses to start if a `multi-select` field's column isn't `jsonb` or it has no `selectOptions`.

## Primary keys

Every entity needs a field with key `id`. It becomes the table's primary key and the `:id` in `/api/<tableName>/:id`.

| `id` column type | Generated by Postgres | Sent by clients on create |
| --- | --- | --- |
| `uuid` | `DEFAULT gen_random_uuid()` | Optional, normally omitted |
| `integer`, `smallint` | `GENERATED BY DEFAULT AS IDENTITY` | Optional, normally omitted |
| any other type | No | Required |

PATCH can't change the primary key. Mark generated ids `readOnly: true` so the admin panel doesn't ask for them.

## Timestamps

Set `dbConfig.timestamps: true` to record when each row was created and last changed:

```ts
dbConfig: { tableName: "products", timestamps: true },
```

This adds two `timestamptz` columns, `created_at` and `updated_at`, which default to `now()`. Every update sets `updated_at` to the current time. Responses include both columns, but clients can't set them: REST request bodies drop them, the MCP tools reject them, and the admin panel shows them read-only.

The option adds two fields with `dbConfig.autoTimestamp`, which you can also put on fields of your own, for example to use other column names:

```ts
{
  key: "insertedAt",
  dbConfig: { columnName: "inserted_at", type: "timestamptz", autoTimestamp: "create" },
  inputOptions: { type: "date", label: "Inserted at", readOnly: true },
},
```

`"create"` fills the column when the row is inserted, and `"update"` also refreshes it on every update. The column must be a `date`, `timestamp` or `timestamptz`.

Turning timestamps on for a table that already exists doesn't add the columns (see [Changing an entity](#changing-an-entity)), and updates fail until they exist. To add them:

```sql
ALTER TABLE products
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
```

## Validation rules

The API checks every request against schemas generated from the entity before any SQL runs.

- **Create (`POST`):** every column is required unless it's `nullable` or a generated primary key. Properties that aren't columns are ignored.
- **Update (`PATCH`):** any subset of columns, but at least one. The primary key can't be included.
- **`required: true`** also rejects empty strings. Non-string columns are already required unless they're nullable.
- **`nullable: true`** lets the property be omitted or `null`.
- **`saveOptions`** apply in this order: `trim`, then the type checks and `required`, then `validate`, then `transform`.

A request that fails validation gets a 400 listing every problem:

```text
Invalid input: role: Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'; email: Required
```

The admin panel's forms check input before sending it, but the API's validation is the one that counts.

## Indexes

- `indexed: true` on a field creates an index named `idx_<table>_<column>`. It's skipped for the primary key and for `unique` columns, which their constraints already index.
- `dbConfig.indexes` adds composite indexes. Name their fields by key or by column name:

  ```ts
  dbConfig: {
    tableName: "orders",
    indexes: [
      { fields: ["customer_id", "placed_at"], unique: false }, // idx_orders_customer_id_placed_at
      { fields: ["store_id", "number"], unique: true },        // uq_orders_store_id_number
    ],
  },
  ```

Index names are cut to Postgres's 63-character limit.

## Relations

`relations` declares links between entities:

```ts
relations: [{ key: "author", type: "many-to-one", targetEntityKey: "users", targetFieldKey: "id" }],
```

The types are `many-to-one`, `one-to-one`, `one-to-many` and `many-to-many`.

> [!IMPORTANT]
> Relations aren't implemented yet. No foreign keys or join tables are created, and the API ignores them. [#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8) tracks the work.

## Changing an entity

Tables are created with `CREATE TABLE IF NOT EXISTS` and never altered, so changing a definition doesn't change a table that already exists. When a definition has columns its table lacks, the backend logs a warning at startup naming them.

Until migrations exist ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)), either:

- alter the table yourself, for example `ALTER TABLE products ADD COLUMN price DOUBLE PRECISION NOT NULL DEFAULT 0;`, or
- in development, drop the table and restart the backend, or wipe the whole database with `pnpm db:reset`.

## Full example

```ts
import type { IEntity } from "./types";

export const ProductEntity: IEntity = {
  key: "products",
  dbConfig: {
    tableName: "products",
    indexes: [{ fields: ["category", "name"], unique: true }],
    timestamps: true,
  },
  display: {
    singularName: "Product",
    pluralName: "Products",
    description: "Items in the catalogue",
  },
  fields: [
    {
      key: "id",
      dbConfig: { columnName: "id", type: "uuid" },
      inputOptions: { type: "uuid", label: "ID", readOnly: true },
    },
    {
      key: "name",
      dbConfig: { columnName: "name", type: "varchar" },
      inputOptions: { type: "text", label: "Name", required: true },
      saveOptions: { trim: true },
    },
    {
      key: "category",
      dbConfig: { columnName: "category", type: "varchar", indexed: true },
      inputOptions: {
        type: "select",
        label: "Category",
        selectOptions: [
          { label: "Furniture", value: "furniture" },
          { label: "Lighting", value: "lighting" },
        ],
      },
    },
    {
      key: "price",
      dbConfig: { columnName: "price", type: "float" },
      inputOptions: { type: "number", label: "Price" },
      saveOptions: {
        validate: (value) => (value < 0 ? { error: "Price can't be negative" } : undefined),
      },
    },
    {
      key: "description",
      dbConfig: { columnName: "description", type: "text", nullable: true },
      inputOptions: { type: "textarea", label: "Description" },
    },
    {
      key: "in_stock",
      dbConfig: { columnName: "in_stock", type: "boolean" },
      inputOptions: { type: "checkbox", label: "In stock" },
    },
  ],
  relations: [],
};
```

At startup, this creates:

```sql
CREATE TABLE IF NOT EXISTS "products" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" VARCHAR(255) NOT NULL,
  "category" VARCHAR(255) NOT NULL,
  "price" DOUBLE PRECISION NOT NULL,
  "description" TEXT,
  "in_stock" BOOLEAN NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_products_category" ON "products" ("category");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_products_category_name" ON "products" ("category", "name");
```

A `POST /api/products` with `{ "name": "  Desk ", "category": "furniture", "price": 120, "in_stock": true }` stores the name as `Desk`. A negative price is rejected with `Invalid input: price: Price can't be negative`.
