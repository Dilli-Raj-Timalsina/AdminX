# Entity definitions

An entity describes one table: its columns, how each column is validated, and how it appears in the admin panel. AdminX generates the table, the API and the admin pages from it.

- [Defining an entity](#defining-an-entity)
- [In a JSON file](#in-a-json-file)
- [Checks](#checks)
- [What you can leave out](#what-you-can-leave-out)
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

For tables that you have already, [`adminx pull`](existing-database.md) writes the definitions.

## In a JSON file

A definition can also be a JSON file, which is easier for tools and AI agents to write and check, and needs no import. It's the same object as in `defineEntity`, with the same options and [what it leaves out](#what-you-can-leave-out) is filled in the same way:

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
- [references](#relations) to an entity that isn't there, or whose id has another type
- an input that can't fill its column, such as a `checkbox` for a `varchar`, and options that are missing, repeated or unused
- [default values](#default-values) that a new record couldn't have
- [rules](#rules) that don't suit the column type or contradict each other, and patterns that aren't valid regular expressions
- indexes and `titleFields` that name fields the entity doesn't have

To run the checks in your own tools, call `findEntityProblems(definitions)` from `adminxjs`, or from `adminxjs/entities` in a browser. It takes a list of definitions, or any other JSON, and returns one `{ message, where, entity, path }` per problem, or an empty list for definitions AdminX accepts. Pass all the entities that refer to each other, or `{ partial: true }` as the third argument when some may be missing. `defineEntity` and `adminx()` throw an `EntityDefinitionError` with the same list in `problems`.

## What you can leave out

`defineEntity` returns a complete entity (the `IEntity` type below), filling in whatever the definition leaves out:

| Left out | Becomes | Example |
| --- | --- | --- |
| `dbConfig.tableName` | `key` in snake_case | `blogPosts` → `blog_posts` |
| `display.pluralName` | `key` in words | `blog_posts` → "Blog posts" |
| `display.singularName` | the plural name without its plural ending. Set it when the guess is wrong. | "Categories" → "Category" |
| a field with key `id` | a `uuid` primary key that Postgres generates, read-only in the admin panel | |
| `dbConfig.columnName` | the field's `key` in snake_case | `inStock` → `in_stock` |
| `inputOptions.label` | the field's `key` in words, with `ID`, `URL`, `ISBN` and similar in capitals. A field with `references` shows a record, so it goes without the `ID`. | `taxId` → "Tax ID", `authorId` → "Author" |
| `inputOptions.type` | the input for the column type, from the [column types](#column-types) table. With `selectOptions`, `select` for text columns and `multi-select` for `jsonb`. With `references`, `select`. | `boolean` → `checkbox` |
| `dbConfig.indexed` on a field with `references` | `true`, unless the field is `unique`, which has an index already | |
| `inputOptions.readOnly` on a `uuid`, `integer` or `smallint` `id` | `true`, since Postgres generates it | |

A complete `IEntity` written out in full is a valid definition too, and `defineEntity` leaves what it sets alone.

## Entity options

```ts
interface IEntity {
  key: string;
  dbConfig: {
    tableName: string;
    indexes?: Array<{ fields: string[]; unique: boolean }>;
  };
  display: { singularName: string; pluralName: string; description?: string; titleFields?: string[] };
  fields: IEntityField[];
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
| `display.titleFields` | The fields that name a record where another one refers to it. See [A record's name](#a-records-name). |
| `fields` | The columns. See [Field options](#field-options). |

## Field options

| Option | Description |
| --- | --- |
| `key` | The field's identifier. The field with key `id` is the primary key. |
| `dbConfig.columnName` | The column name in Postgres, and the property name in API requests and responses. |
| `dbConfig.type` | The column type. See [Column types](#column-types). |
| `dbConfig.nullable` | Allows `NULL`: the property may be omitted or sent as `null`. Without it, the column is `NOT NULL`. |
| `dbConfig.default` | The value a new record gets when nobody gives it one, such as `"todo"`, `0` or `false`. See [Default values](#default-values). |
| `dbConfig.unique` | Adds a `UNIQUE` constraint. Duplicates are rejected with 409. |
| `dbConfig.indexed` | Creates an index on the column. |
| `dbConfig.references` | The key of the entity whose record the column holds the id of. See [Relations](#relations). |
| `dbConfig.onDelete` | What happens to this record when the one it refers to is deleted: `"restrict"`, `"cascade"` or `"set-null"`. See [When a record is deleted](#when-a-record-is-deleted). |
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

The admin panel's create form and edit dialog show an input for each field, chosen by `inputOptions.type`, and check each value against the column type, `required`, `nullable` and the [rules](#rules) before sending it. A field with `references` gets a list of records to choose from, by name and with a search. To type ids instead, set `inputOptions.type` to `uuid`, or to the input for the id's type. An empty input becomes `null` in a nullable column. The edit dialog shows read-only fields too, and sends only the fields that changed. When the API rejects a value, such as a duplicate, its message appears on that input.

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
| `date` | `DATE` | `YYYY-MM-DD`, such as `2025-01-31` | `YYYY-MM-DD` | `date` |
| `timestamp` | `TIMESTAMP` | ISO 8601 date-time, such as `2025-01-31T09:30:00`, or a date | ISO 8601 date-time or date | `date` |
| `timestamptz` | `TIMESTAMPTZ` | ISO 8601 date-time, such as `2025-01-31T09:30:00Z`, or a date | ISO 8601 date-time or date | `date` |
| `jsonb` | `JSONB` | any JSON value | a [multi-select](#multi-select)'s options; otherwise only `null` | `json`, or `multi-select` |
| `uuid` | `UUID` | UUID string | UUID | `uuid` |

[Filters](api.md#filters) lists the operators each type takes, such as `gte` for numbers and dates and `contains` for text.

Numbers must be JSON numbers, not strings: `{ "price": 120 }`, not `{ "price": "120" }`. Dates and times must be ISO 8601; [Dates and times](api.md#dates-and-times) lists the forms. A `date` column is returned as `YYYY-MM-DD` text, the same calendar day in every time zone.

**`timestamp` or `timestamptz`?** A `timestamptz` is a moment, such as when an order was placed: the API returns it in UTC, and the admin panel shows it in each reader's time zone. A `timestamp` is a time on the clock, such as a shop opening at 09:30: everyone gets the time that was entered. When in doubt, use `timestamptz`.

`saveOptions.validate` and `saveOptions.transform` get a `jsonb` value as parsed JSON, such as an array, not as text. Postgres doesn't keep the order of an object's keys in `jsonb`.

Lists can be [sorted](api.md#listing) by every column except `jsonb` ones, and their search looks in the `char`, `varchar` and `text` columns. Both also work with the names of [related records](api.md#related-records).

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

## Default values

`dbConfig.default` is what a new record gets when nobody gives the field a value:

```json
{ "key": "status", "dbConfig": { "type": "varchar", "default": "todo" } },
{ "key": "isActive", "dbConfig": { "type": "boolean", "default": true } },
{ "key": "tags", "dbConfig": { "type": "jsonb", "default": [] } }
```

- **On create,** the field is optional, in the API, the MCP tools and [CSV imports](api.md#importing-csv). It doesn't have to be `nullable` for that, so the column is never empty. `null` isn't the same as leaving it out: a `nullable` column stores it, and any other refuses it.
- **On update,** nothing changes: a PATCH only touches what it's sent.
- **In the admin panel,** the create form starts with it, and people can change it.
- **In the table,** it's the column's `DEFAULT`, so rows that something else adds get it too. For a table that's there already, run [`adminx migrate`](migrations.md). When the column is new, the rows there get the default as well, so a required one doesn't need `--fill`.

A default is one fixed value, and it has to be one that a create would accept: of the column's type, one of the `selectOptions`, and within the field's [rules](#rules). `saveOptions.transform` doesn't change it. Dates and times are ISO 8601 text, and a `timestamptz` needs an offset, such as `"2025-01-31T09:30:00Z"`. For the current time, use [`autoTimestamp`](#timestamps) instead. Ids, `unique` fields and fields with `references` can't have a default.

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

`"create"` fills the column when the row is inserted, and `"update"` also refreshes it on every update. The column must be a `date`, `timestamp` or `timestamptz`. It's required, unless `nullable` is `true`: that's for tables made by something else, whose rows may have no time in it.

After you turn timestamps on for a table that already exists, run [`adminx migrate`](migrations.md) to add the columns: updates fail until they exist. The rows that are there get the current time in both.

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

A field can hold the id of a record of another entity. Say so with `references`, which names the other entity by its key:

```json
{
  "key": "appointments",
  "fields": [
    { "key": "patientId", "dbConfig": { "type": "uuid", "references": "patients", "onDelete": "cascade" } },
    { "key": "doctorId", "dbConfig": { "type": "uuid", "references": "doctors" } },
    { "key": "startsAt", "dbConfig": { "type": "timestamptz" } }
  ]
}
```

The columns become foreign keys, so Postgres refuses an appointment with a doctor who doesn't exist:

```sql
CREATE TABLE IF NOT EXISTS "appointments" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "patient_id" UUID NOT NULL REFERENCES "patients" ("id") ON DELETE CASCADE,
  "doctor_id" UUID NOT NULL REFERENCES "doctors" ("id"),
  "starts_at" TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_appointments_patient_id" ON "appointments" ("patient_id");
CREATE INDEX IF NOT EXISTS "idx_appointments_doctor_id" ON "appointments" ("doctor_id");
```

Everything else follows from the definition:

- **The admin panel** shows the doctor's name instead of an id, as a link to the doctor's page. Forms have a searchable list of doctors to choose from.
- **The API** returns the doctor with the appointment when you ask for it, with [`?include=doctor`](api.md#related-records). Lists sort by the doctor's name with `?sort=doctor`, and `search` looks in it.
- **AI agents** do the same over MCP, where `describe_entities` tells them which entities refer to which.

`type` is that of the other entity's id: `uuid`, unless it has [another one](#primary-keys). An entity can refer to itself, as with a task's `parentId`, and two entities can refer to each other. It doesn't matter which one you list first.

### Kinds of relations

| Relation | What to define |
| --- | --- |
| **Many to one:** an appointment has one doctor, and a doctor has many appointments | `references` in the appointment's `doctorId`. The doctor needs nothing: `GET /api/appointments?doctor_id=<id>` lists their appointments. |
| **One to one:** a user has one profile | The same in the profile's `userId`, with `unique: true` |
| **Optional:** a book may have no author | The same in the book's `authorId`, with `nullable: true` |
| **Many to many:** a student takes many courses, and a course has many students | An entity for the links between them, which refers to both |

Here is one for the students and their courses. Its unique index refuses the same pair twice:

```json
{
  "key": "enrollments",
  "dbConfig": { "indexes": [{ "fields": ["studentId", "courseId"], "unique": true }] },
  "fields": [
    { "key": "studentId", "dbConfig": { "type": "uuid", "references": "students", "onDelete": "cascade" } },
    { "key": "courseId", "dbConfig": { "type": "uuid", "references": "courses", "onDelete": "cascade" } }
  ]
}
```

It's an entity like any other, so it can have more fields, such as a grade.

### When a record is deleted

`onDelete` says what happens to a record when the one it refers to is deleted:

| `onDelete` | What happens |
| --- | --- |
| `"restrict"` | Nothing is deleted: the other record has to stay as long as this one refers to it. This is the default. The API answers with a 409, such as `Can't delete this doctor: appointments still refer to it. Change or delete those first.` |
| `"cascade"` | This record is deleted too. |
| `"set-null"` | This record stays, and its column is emptied. The field has to be `nullable`. |

People see this before they delete anything: the admin panel's dialog says what will happen to the records that refer to this one. Agents read it in the description of the delete tool.

### A record's name

Where one record refers to another, the admin panel shows the other one's name. That's its `name`, `title` or `fullName`, or its `firstName` and `lastName`, or else the first text field that isn't a list of options. To choose other fields, set `display.titleFields`:

```json
"display": { "titleFields": ["number", "placedOn"] }
```

An entity without a text field has no name. The panel then shows a few of the record's values, and lists aren't sorted or searched by it.

### If you used `relations`

Definitions once took a list of `relations`, and AdminX never did anything with it. Now it refuses the definition, and says which `references` to write instead. An empty list is still accepted.

## Changing an entity

AdminX creates the table of a new entity when it starts, but it doesn't change the columns of a table that exists. When one no longer matches its definition, AdminX logs what's different, and requests that use a missing column fail. `adminx migrate` changes the table, and keeps the rows and their values:

```sh
npx adminx migrate
```

It shows the SQL and asks before it runs it. [Migrations](migrations.md) says what each change in a definition does to the table, how to rename a column without losing its values, and how to migrate in a deployment.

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
