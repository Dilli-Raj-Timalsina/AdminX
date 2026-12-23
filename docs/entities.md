# Entity definitions

An entity describes one table: its columns, how each column is validated, and how it appears in the admin panel. AdminX generates the table, the API and the admin pages from it.

- [Defining an entity](#defining-an-entity)
- [In a JSON file](#in-a-json-file)
- [Checks](#checks)
- [Defaults](#defaults)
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

## Defining an entity

Write each entity with `defineEntity`, usually one file per entity, and list them in the `entities` array of `adminx.config.ts`:

```ts
// entities/products.ts
import { defineEntity } from "adminxjs";

export const products = defineEntity({
  key: "products",
  display: { description: "Items in the catalogue" },
  fields: [
    { key: "name", dbConfig: { type: "varchar", unique: true }, inputOptions: { required: true } },
    { key: "price", dbConfig: { type: "float" } },
  ],
});
```

```ts
// adminx.config.ts
import { defineConfig } from "adminxjs";
import { products } from "./entities/products.js";

export default defineConfig({ entities: [products] });
```

`adminx dev` restarts when you save either file. AdminX creates the table at startup, serves `/api/<tableName>`, and the admin panel lists the entity in its sidebar.

## In a JSON file

A definition can also be a JSON file, which is easier for tools and AI agents to write and check, and needs no import. It's the same object as in `defineEntity`, with the same options and [defaults](#defaults):

```json
{
  "$schema": "../node_modules/adminxjs/entity.schema.json",
  "key": "customers",
  "dbConfig": { "timestamps": true },
  "fields": [
    { "key": "name", "dbConfig": { "type": "varchar" }, "inputOptions": { "required": true } },
    { "key": "email", "dbConfig": { "type": "varchar", "unique": true }, "saveOptions": { "format": "email" } }
  ]
}
```

List the file's folder in `entities`, once, and AdminX serves every `.json` file directly in it, one entity per file:

```ts
export default defineConfig({ entities: [products, "./entities"] });
```

- **Mix them freely.** Definitions from code, folders and single files, such as `"./entities/customers.json"`, can stand in the same list. A folder only adds its JSON files: import the definitions in its `.ts` files as before.
- **Only functions need TypeScript.** `saveOptions.validate` and `saveOptions.transform` can't be written in JSON. The [rules](#rules), such as `min`, `pattern` and `format`, can, and cover most checks.
- **`$schema` is optional.** It points your editor at the format's [JSON Schema](https://json-schema.org), for completion and errors as you type. The package includes it as `adminxjs/entity.schema.json`, so your own tools can use it too.
- **Paths** are relative to the config file for the CLI. An app that calls `adminx()` itself reads them relative to its working directory; use an absolute path if that varies.
- **Deploy the files too.** AdminX reads them when it starts, so a build that ships only compiled code has to include them. If your app is bundled, import them instead:

  ```ts
  import { type EntityDefinition, defineConfig } from "adminxjs";
  import customers from "./entities/customers.json" with { type: "json" };

  export default defineConfig({ entities: [customers as EntityDefinition] });
  ```

## Checks

AdminX checks every definition before it starts, and refuses to start if one has mistakes. `adminx check` runs the same checks without a database. Both list every problem at once, with its place and how to fix it:

```text
4 problems in the entity definitions:
- entities/tasks.json, field "title", name: unknown property. Did you mean "key"?
- entities/tasks.json, field "title", required: unknown property. Use inputOptions.required instead.
- entities/tasks.json, field "title", dbConfig.type: "string" isn't a column type. Did you mean varchar?
- entities/tasks.json, field "effort", saveOptions.minLength: works on text columns, and this is an integer column. To limit a number, use min.
```

They refuse:

- properties AdminX doesn't know, and values of the wrong type
- table and column names that aren't plain identifiers: letters, digits and underscores, not starting with a digit, and at most 63 characters
- two entities with the same key or table, and two fields with the same key or column
- an input that can't fill its column, such as a `checkbox` for a `varchar`, and options that are missing, repeated or unused
- [rules](#rules) that don't suit the column type or contradict each other, and patterns that aren't valid regular expressions
- indexes on fields the entity doesn't have

To run the checks in your own tools, call `findEntityProblems(definitions)` from `adminxjs`, or from `adminxjs/entities` in a browser. It takes a list of definitions, or any other JSON, and returns one `{ message, where, entity, path }` per problem, or an empty list for definitions AdminX accepts. `defineEntity` and `adminx()` throw an `EntityDefinitionError` with the same list in `problems`.

## Defaults

`defineEntity` returns a complete entity (the `IEntity` type below), filling in whatever the definition leaves out:

| Left out | Becomes | Example |
| --- | --- | --- |
| `dbConfig.tableName` | `key` in snake_case | `blogPosts` → `blog_posts` |
| `display.pluralName` | `key` in words | `blog_posts` → "Blog posts" |
| `display.singularName` | the plural name without its plural ending. Set it when the guess is wrong. | "Categories" → "Category" |
| a field with key `id` | a `uuid` primary key that Postgres generates, read-only in the admin panel | |
| `dbConfig.columnName` | the field's `key` in snake_case | `inStock` → `in_stock` |
| `inputOptions.label` | the field's `key` in words, with `ID`, `URL`, `ISBN` and similar in capitals | `authorId` → "Author ID" |
| `inputOptions.type` | the input for the column type, from the [column types](#column-types) table. With `selectOptions`, `select` for text columns and `multi-select` for `jsonb`. | `boolean` → `checkbox` |
| `inputOptions.readOnly` on a `uuid`, `integer` or `smallint` `id` | `true`, since Postgres generates it | |
| `relations` | `[]` | |

A complete `IEntity` written out in full is a valid definition too, and `defineEntity` leaves what it sets alone.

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
| `display.singularName`, `display.pluralName` | Labels in the admin panel, such as "New user" and "Users", and in the API docs. |
| `display.description` | Shown on the dashboard, in the entity viewer and in the API docs. |
| `fields` | The columns. See [Field options](#field-options). |
| `relations` | Declared links to other entities. Not created yet; see [Relations](#relations). |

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
| `saveOptions.min`, `saveOptions.max` | The lowest and highest value of a number column. See [Rules](#rules). |
| `saveOptions.minLength`, `saveOptions.maxLength` | The fewest and most characters of a text column. |
| `saveOptions.pattern`, `saveOptions.patternMessage` | A regular expression that a text column's values must match, and what to say when one doesn't. |
| `saveOptions.format` | What a text column's values must be: `"email"` or `"url"`. |
| `saveOptions.validate` | `(value) => ({ error: "message" })` or `undefined`, for any other check. A returned error rejects the request with 400. It runs on the server, for REST and MCP requests alike, and the admin panel shows its message on the input. |
| `saveOptions.transform` | `(value) => newValue`. Runs on the server after validation, before the value is saved. |
| `displayOptions.format` | Deprecated: the admin panel runs in the browser and no longer receives functions, so it has no effect. Admin tables show dates, numbers, booleans and select labels in a readable form on their own. |

The admin panel's create form and edit dialog show an input for each field, chosen by `inputOptions.type`, and check each value against the column type, `required`, `nullable` and the [rules](#rules) before sending it. An empty input becomes `null` in a nullable column. The edit dialog shows read-only fields too, and sends only the fields that changed. When the API rejects a value, such as a duplicate, its message appears on that input.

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

The API accepts an array of the listed values, such as `["ebook", "hardcover"]`, keeps each value once, and returns the array. An empty array is allowed unless the field has `inputOptions.required`. The admin panel shows a checkbox per option.

## Primary keys

Every entity has a field with key `id`, which `defineEntity` adds as a generated `uuid` if the definition has none. It becomes the table's primary key and the `:id` in `/api/<tableName>/:id`. To use another type, define the field yourself:

```ts
{ key: "id", dbConfig: { type: "integer" } }, // GENERATED BY DEFAULT AS IDENTITY, read-only in the admin panel
```

| `id` column type | Generated by Postgres | Sent by clients on create |
| --- | --- | --- |
| `uuid` | `DEFAULT gen_random_uuid()` | Optional, normally omitted |
| `integer`, `smallint` | `GENERATED BY DEFAULT AS IDENTITY` | Optional, normally omitted |
| any other type | No | Required |

PATCH can't change the primary key. `defineEntity` marks generated ids `readOnly: true` so the admin panel doesn't ask for them.

## Timestamps

Set `dbConfig.timestamps: true` to record when each row was created and last changed:

```ts
dbConfig: { timestamps: true },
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
- **`saveOptions`** apply in this order: `trim`, then the type checks and `required`, then the [rules](#rules), then `validate` if the rules pass, then `transform`.

A request that fails validation gets a 400 listing every problem:

```text
Invalid input: role: Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'; email: Required
```

The admin panel's forms check types, required values and rules before sending them, and show the API's messages, such as those from `saveOptions.validate`, on the inputs they concern.

### Rules

The rules in `saveOptions` are data, not code, so they work in TypeScript and in JSON files. The REST API, the MCP tools and the admin panel's forms all apply them, with the same messages. The API docs, the MCP tool schemas and `/llms.txt` describe them, so clients know them before they send anything.

| Rule | Columns | Example | Message |
| --- | --- | --- | --- |
| `min` | `smallint`, `integer`, `float` | `min: 0` | Price must be at least 0 |
| `max` | `smallint`, `integer`, `float` | `max: 5` | Rating must be at most 5 |
| `minLength` | `char`, `varchar`, `text` | `minLength: 8` | Code must be at least 8 characters long |
| `maxLength` | `char`, `varchar`, `text` | `maxLength: 280` | Summary must be at most 280 characters long |
| `format` | `char`, `varchar`, `text` | `format: "email"` | Email must be an email address, such as ada@example.com |
| | | `format: "url"` | Website must be a web address, such as https://example.com |
| `pattern` | `char`, `varchar`, `text` | `pattern: "^[A-Z]{3}-\\d+$"` | Code must match the pattern ^[A-Z]{3}-\d+$ |

```ts
{
  key: "sku",
  dbConfig: { type: "varchar", unique: true },
  saveOptions: { trim: true, pattern: "^[A-Z]{3}-\\d+$", patternMessage: "Use a code like ABC-123" },
},
```

- **`min` and `max`** include the number itself. **Lengths** count characters as Postgres does, so an emoji is one.
- **`pattern`** is a regular expression as text, so its backslashes are doubled, in TypeScript and JSON alike. It matches anywhere in the value unless it starts with `^` and ends with `$`. `patternMessage` replaces the message. Avoid a repeat inside a repeat, such as `(a+)+`: some values take such a pattern minutes to check.
- **`format: "url"`** takes only `http` and `https` addresses, so a saved link can't run a script.
- **Empty text** breaks `format`, `minLength` and most patterns. To make such a field optional, set `nullable: true` and send `null`, as the admin panel does for an empty input.
- **Existing rows** aren't checked. A rule applies when a value is created or updated, not to filters.

For anything else, such as a check that depends on today's date, use a function in TypeScript:

```ts
{
  key: "dueOn",
  dbConfig: { type: "date" },
  saveOptions: {
    validate: (value) => (Date.parse(value) < Date.now() ? { error: "Pick a date in the future" } : undefined),
  },
},
```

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

Tables are created with `CREATE TABLE IF NOT EXISTS` and never altered, so changing a definition doesn't change a table that already exists. When a definition has columns its table lacks, AdminX logs a warning at startup naming them.

Until migrations exist ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)), either:

- alter the table yourself, for example `ALTER TABLE products ADD COLUMN price DOUBLE PRECISION NOT NULL DEFAULT 0;`, or
- in development, drop the table and restart AdminX.

`adminx generate sql` prints the `CREATE TABLE` statement AdminX expects, to compare with the table you have.

## Full example

```ts
import { defineEntity } from "adminxjs";

export const products = defineEntity({
  key: "products",
  dbConfig: {
    indexes: [{ fields: ["category", "name"], unique: true }],
    timestamps: true,
  },
  display: { description: "Items in the catalogue" },
  fields: [
    {
      key: "name",
      dbConfig: { type: "varchar" },
      inputOptions: { required: true },
      saveOptions: { trim: true },
    },
    {
      key: "category",
      dbConfig: { type: "varchar", indexed: true },
      inputOptions: {
        selectOptions: [
          { label: "Furniture", value: "furniture" },
          { label: "Lighting", value: "lighting" },
        ],
      },
    },
    {
      key: "price",
      dbConfig: { type: "float" },
      saveOptions: { min: 0 },
    },
    {
      key: "description",
      dbConfig: { type: "text", nullable: true },
    },
    {
      key: "inStock",
      dbConfig: { type: "boolean" },
    },
  ],
});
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

A `POST /api/products` with `{ "name": "  Desk ", "category": "furniture", "price": 120, "in_stock": true }` stores the name as `Desk`. A negative price is rejected with `Invalid input: price: Price must be at least 0`.
