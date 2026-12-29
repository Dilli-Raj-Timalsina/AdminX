<div align="center">

# AdminX

**Define your data once. Get Postgres tables, a REST API, an admin panel, API docs and tools for AI agents.**

[![CI](https://github.com/Dilli-Raj-Timalsina/AdminX/actions/workflows/ci.yml/badge.svg)](https://github.com/Dilli-Raj-Timalsina/AdminX/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Dilli-Raj-Timalsina/AdminX)](https://github.com/Dilli-Raj-Timalsina/AdminX/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=nodedotjs&logoColor=white)](#quick-start)
[![PostgreSQL 13+](https://img.shields.io/badge/postgres-13%2B-4169E1?logo=postgresql&logoColor=white)](docs/configuration.md#database)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Admin panel](#the-admin-panel) · [Quick start](#quick-start) · [Define your data](#define-your-data) · [AI tools](#tools-for-ai-agents) · [REST API](#the-rest-api) · [CLI](#the-cli) · [Express](#use-it-in-an-express-app) · [Configuration](#configuration) · [Security](#security)

<p><img src="docs/images/hero.webp" alt="A definition of products in JSON, the admin panel page AdminX makes from it, and an AI agent that asks AdminX for the sales of each month" width="100%"></p>

</div>

AdminX is an npm package for Node.js and Postgres. You describe each kind of record in a JSON or TypeScript file, and AdminX creates its table and serves everything around it: on its own with one command, or inside the Express app you already have. From one definition you get:

| Part | What's in it |
| --- | --- |
| **Database** | A Postgres table with its keys, constraints and indexes, created at startup. [One command](#change-it-later) changes it when the definition does. |
| **[REST API](#the-rest-api)** | Endpoints to list, aggregate, get, create, update and delete records, with filters, sorting, search and paging, and to [export and import them as CSV](#export-and-import-csv) |
| **[Admin panel](#the-admin-panel)** | A dashboard, searchable tables, and forms with the right input for each field. [Related records](#connect-your-data) show by name. |
| **[API docs](#api-docs)** | Swagger UI, an OpenAPI document and a Markdown reference |
| **[AI tools](#tools-for-ai-agents)** | MCP tools to read and change the records, and four more that add new entities with your approval |

The same rules hold everywhere. A value the API refuses is refused by the forms and the AI tools too, with the same message.

> [!NOTE]
> AdminX is in early development, so the entity format and the API may change before 1.0. It has no login of its own yet: keep it on your machine or a private network, or put it [behind your own authentication](#security).

## The admin panel

Every project gets these pages. The shop in the pictures is [three JSON files and a config](e2e/readme/shop/), with no other code.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/dashboard.webp" alt="The dashboard, with a card and a record count for customers, orders and products"><br>
      <b>Dashboard.</b> Every entity with its number of records, and links to everything else.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/list.webp" alt="The orders list with each order's customer, searched for shipped orders and sorted by date"><br>
      <b>Lists.</b> Search, filter, sort and page through the records, and choose the columns to show. The URL keeps all of that, so you can share what you see. Orders show their customer's name. Export the rows as CSV, or import a file.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/record.webp" alt="The page of one order, with all its fields and a link to its customer"><br>
      <b>Records.</b> Each one has a page to share, with every value whole and links to the records it refers to.
    </td>
    <td valign="top">
      <img src="docs/images/delete.webp" alt="A dialog that asks before it deletes a customer, and says that orders refer to it"><br>
      <b>Deleting.</b> It asks first, and says what happens to the records that refer to this one.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/form.webp" alt="The form for a new product, with messages under the price and the category"><br>
      <b>New records.</b> The right input for each field. Mistakes show under the input before anything is sent.
    </td>
    <td valign="top">
      <img src="docs/images/edit.webp" alt="A dialog for editing an order, with the list of customers to choose from opened"><br>
      <b>Editing.</b> The same form in a dialog, which sends only what you changed. You choose related records by name.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/connect.webp" alt="The page that shows how to connect Claude Code, Cursor and VS Code"><br>
      <b>Connect an AI client.</b> The command and the settings for your server, ready to copy.
    </td>
    <td valign="top">
      <img src="docs/images/api-docs.webp" alt="Swagger UI, with the endpoint for creating a product opened"><br>
      <b>API docs.</b> Swagger UI for every endpoint, to read and to try out.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/definitions.webp" alt="The entity definitions page, with the fields of an order and what its customer_id refers to"><br>
      <b>Entity definitions.</b> Each entity's fields, columns, options and relations, and its code.
    </td>
    <td valign="top">
      <img src="docs/images/designer.webp" alt="The entity designer, showing the code of a new suppliers entity"><br>
      <b>Entity designer.</b> Fill in a form, and copy the definition it writes into your project.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/images/dark.webp" alt="The list of products on a dark page"><br>
      <b>Light or dark.</b> The panel follows your system's setting, and the menu at the top right changes it.
    </td>
  </tr>
</table>

## Quick start

<!-- not-on-npm -->
### Try it from this repository

The `adminxjs` package isn't on npm yet. Until its first release there, run AdminX from a clone. You need Node.js 24 (or 22.22 and later), [pnpm](https://pnpm.io/installation) and Docker:

```sh
git clone https://github.com/Dilli-Raj-Timalsina/AdminX.git
cd AdminX
pnpm install
cp playground/.env.example playground/.env
pnpm db:up    # Postgres 17 on localhost:5433, in Docker
pnpm dev
```

Open http://localhost:3000/admin. The sample entities are in [`playground/entities/`](playground/entities/). Save a definition there, such as [the one below](#define-your-data), and AdminX restarts with its table, endpoints and pages.

To use AdminX in a project of your own today, build the package and install the file:

```sh
pnpm build && pnpm pack:adminx    # writes dist/adminxjs-<version>.tgz
cd ../my-app
npm install ../AdminX/dist/adminxjs-*.tgz
npx adminx init && npx adminx dev
```

### Install it from npm

These commands work from the first npm release on.

<!-- /not-on-npm -->
You need Node.js 22 or later, and Postgres 13 or later. Start a new project, with a database in Docker:

```sh
npm create adminx@latest my-app
cd my-app
npm run db:up
npm run dev
```

Or add AdminX to a project you already have:

```sh
npm install adminxjs
npx adminx init    # writes a config, an example entity and a .env for your database's URL
npx adminx dev     # creates the tables, and restarts when you change a definition
```

If your database has tables already, run `npx adminx pull` instead of `init`: it [writes their definitions for you](#start-from-a-database-you-have).

pnpm, Yarn and Bun work the same way. Then open:

| Page | URL |
| --- | --- |
| Admin panel | http://localhost:8080/admin |
| REST API | http://localhost:8080/api/products |
| API docs | http://localhost:8080/api-docs |
| MCP endpoint, for AI agents | http://localhost:8080/mcp |
| API summary, for language models | http://localhost:8080/llms.txt |
| Health check | http://localhost:8080/health-check |

## Define your data

An entity is one kind of record. This file, `entities/products.json`, is everything behind the products in the pictures:

```json
{
  "key": "products",
  "dbConfig": { "timestamps": true },
  "display": { "description": "Things for sale" },
  "fields": [
    {
      "key": "name",
      "dbConfig": { "type": "varchar", "unique": true },
      "inputOptions": { "required": true }
    },
    {
      "key": "price",
      "dbConfig": { "type": "float" },
      "saveOptions": { "min": 0 }
    },
    {
      "key": "category",
      "dbConfig": { "type": "varchar", "indexed": true },
      "inputOptions": {
        "selectOptions": [
          { "label": "Furniture", "value": "furniture" },
          { "label": "Lighting", "value": "lighting" },
          { "label": "Accessories", "value": "accessories" }
        ]
      }
    },
    {
      "key": "tags",
      "dbConfig": { "type": "jsonb", "nullable": true },
      "inputOptions": {
        "selectOptions": [
          { "label": "New", "value": "new" },
          { "label": "Bestseller", "value": "bestseller" },
          { "label": "On sale", "value": "sale" }
        ]
      }
    },
    { "key": "inStock", "dbConfig": { "type": "boolean" } },
    { "key": "releasedOn", "dbConfig": { "type": "date", "nullable": true } }
  ]
}
```

AdminX adds the `id`, names the columns (`inStock` becomes `in_stock`), writes the labels and picks an input for each field. It creates this table when it starts:

```sql
CREATE TABLE IF NOT EXISTS "products" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" VARCHAR(255) NOT NULL UNIQUE,
  "price" DOUBLE PRECISION NOT NULL,
  "category" VARCHAR(255) NOT NULL,
  "tags" JSONB,
  "in_stock" BOOLEAN NOT NULL,
  "released_on" DATE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_products_category" ON "products" ("category");
```

List the folder once in `adminx.config.ts`, and every JSON file in it is an entity. `adminx init` sets this up for you. Its example is a smaller `products` in TypeScript, so replace that one if you want to add this file. If AdminX has made its table already, [migrate it](#change-it-later):

```ts
import { defineConfig } from "adminxjs";

export default defineConfig({
  entities: ["./entities"],
  admin: { title: "Shop admin" },
});
```

A definition can also be TypeScript, which has the same options and can hold functions. Import it in the config, and list it next to the folder, as in `entities: [tasks, "./entities"]`:

```ts
import { defineEntity } from "adminxjs";

export const tasks = defineEntity({
  key: "tasks",
  fields: [
    {
      key: "title",
      dbConfig: { type: "varchar" },
      inputOptions: { required: true },
      saveOptions: { trim: true },
    },
    {
      key: "dueOn",
      dbConfig: { type: "date", nullable: true },
      saveOptions: {
        validate: (value) =>
          Date.parse(value) < Date.now() ? { error: "Pick a later date" } : undefined,
      },
    },
  ],
});
```

### Connect your data

Records can refer to each other. An order in the shop belongs to a customer, so a field in `entities/orders.json` holds the customer's id, and `references` says whose id it is:

```json
{ "key": "customerId", "dbConfig": { "type": "uuid", "references": "customers" } }
```

| Where | What it does |
| --- | --- |
| **Database** | The column is a foreign key, so an order can't belong to a customer who doesn't exist. |
| **Admin panel** | Orders show the customer's name, which opens the customer's page. In the form, you choose the customer from a list with a search. |
| **REST API** | `/api/orders?include=customer` returns each order with its customer. `sort=customer` sorts by their names, and a search for `maya` finds Maya's orders. |
| **AI tools** | They do the same, and `describe_entities` tells the agent which entities refer to which. |

`onDelete` says what happens to the orders when their customer is deleted. With `restrict`, the default, a customer who has orders can't be deleted. `cascade` deletes the orders too, and `set-null` keeps them without a customer. The panel tells you which before you delete anything.

The [relations guide](docs/entities.md#relations) has a definition for each kind, one-to-one and many-to-many included.

### Start from a database you have

`npx adminx pull` reads the tables in your database and writes a definition for each. It finds primary keys, foreign keys, enums, lengths, unique columns and indexes, and it never changes the database:

```text
Read 5 tables of public on localhost:5432/shop:

  + entities/customers.json 4 fields
      Left out password_hash: it looks like a secret. Add it to the fields if it isn't one.
  + entities/orders.json 6 fields
  + entities/products.json 3 fields
  - order_items: skipped, because its primary key is order_id and product_id together, and AdminX needs one of a single column
  - schema_migrations: skipped, because another tool keeps track of its migrations in it
```

`npx adminx dev` then serves all of them. The [guide to existing databases](docs/existing-database.md) says what becomes of each type, and what to do before others can reach it.

### Mistakes come with the fix

`npx adminx check` reads every definition, without a database, and lists all the mistakes at once:

```text
3 problems in the entity definitions:
- entities/tasks.json, field "title", name: unknown property. Did you mean "key"?
- entities/tasks.json, field "title", required: unknown property. Use inputOptions.required instead.
- entities/tasks.json, field "title", dbConfig.type: "string" isn't a column type. Did you mean varchar?
```

AdminX runs the same check when it starts. For completion and errors in your editor as you type, begin a JSON file with `"$schema": "../node_modules/adminxjs/entity.schema.json"`.

### Change it later

Add a field, rename one or make it required, and run `npx adminx migrate`. It compares your tables with the definitions, shows you the SQL, and asks before it changes anything. The rows keep their values:

```text
products
  + Add the column supplier (VARCHAR(255))

  ALTER TABLE "products" ADD COLUMN "supplier" VARCHAR(255);

Apply this change to localhost:5432/shop? (y/N)
```

When only you can decide something, such as what the existing rows get in a new required column, it changes nothing and says which option to add. The [migrations guide](docs/migrations.md) covers renames, new types, deployments and other migration tools.

### Every type, option and rule

<details>
<summary><b>Column types</b>: twelve, from <code>varchar</code> to <code>jsonb</code>, each with its input</summary>

| `dbConfig.type` | In Postgres | Takes | Input in the forms |
| --- | --- | --- | --- |
| `varchar` | `VARCHAR(255)` | text of at most 255 characters | `text`, or `select` with `selectOptions` |
| `text` | `TEXT` | text of any length | `textarea` |
| `char` | `CHAR(1)` | one character | `text` |
| `integer` | `INTEGER` | a whole number | `number` |
| `smallint` | `SMALLINT` | a whole number from -32,768 to 32,767 | `number` |
| `float` | `DOUBLE PRECISION` | any number | `number` |
| `boolean` | `BOOLEAN` | `true` or `false` | `checkbox` |
| `date` | `DATE` | a date, such as `2026-12-24` | `date` |
| `timestamp` | `TIMESTAMP` | a date and time without a time zone, such as `2026-12-24T09:30:00` | `date` |
| `timestamptz` | `TIMESTAMPTZ` | a moment in time, such as `2026-12-24T09:30:00Z` | `date` |
| `uuid` | `UUID` | a UUID, such as another record's id | `uuid`, or a list of the records with `references` |
| `jsonb` | `JSONB` | any JSON, or a list of options | `json`, or `multi-select` with `selectOptions` |

Every entity has an `id`, a UUID that Postgres generates. Define a field with the key `id` to use another type.

</details>

<details>
<summary><b>Entity options</b>: names, timestamps and indexes</summary>

| Option | What it's for |
| --- | --- |
| `key` | The entity's name, such as `products` or `blogPosts`. The only option besides `fields` that's required. |
| `fields` | The columns, each with the [field options](docs/entities.md#field-options) below. |
| `dbConfig.tableName` | The table, and the last part of the URL: `/api/<table>`. Default: the key in snake_case. |
| `dbConfig.timestamps` | Adds `created_at` and `updated_at`, which the database fills in. |
| `dbConfig.indexes` | Indexes on several columns, such as `{ "fields": ["category", "name"], "unique": true }`. |
| `display.singularName`, `display.pluralName` | The names in the admin panel and the docs. Default: the key in words. |
| `display.description` | A sentence for the dashboard and the docs. |
| `display.titleFields` | The fields that name a record where another one refers to it, such as `["firstName", "lastName"]`. Default: the ones that look like a name. |

</details>

<details>
<summary><b>Field options</b>: the column, the input and what's saved</summary>

| Option | What it's for |
| --- | --- |
| `key` | The field's name. |
| `dbConfig.type` | The column type, from the table above. |
| `dbConfig.columnName` | The column, and the property in the API. Default: the key in snake_case. |
| `dbConfig.nullable` | Lets the value be left out or `null`. Without it, a value is required, unless there's a `default`. |
| `dbConfig.default` | What a new record gets when nobody gives it a value, such as `"todo"` or `false`. The field is then optional on create, and forms start with it. |
| `dbConfig.unique` | Refuses a value that another record has, with a 409. |
| `dbConfig.indexed` | Adds an index, for columns that are often filtered. |
| `dbConfig.references` | The key of the entity whose record this column holds the id of. |
| `dbConfig.onDelete` | What happens to this record when that one is deleted: `restrict` refuses to delete it, `cascade` deletes this one too, and `set-null` empties the column. |
| `dbConfig.autoTimestamp` | `"create"` or `"update"`: the database writes the time into the column. |
| `inputOptions.type` | The input: `text`, `textarea`, `number`, `checkbox`, `select`, `multi-select`, `date`, `json` or `uuid`. Default: the one for the column type. |
| `inputOptions.selectOptions` | The choices, each `{ "label", "value" }`. The API takes only these. |
| `inputOptions.required` | Refuses empty text and empty lists. |
| `inputOptions.label`, `inputOptions.placeholder`, `inputOptions.helpText` | The texts around the input. AI agents read the label and the help text too. |
| `inputOptions.readOnly`, `inputOptions.hidden` | Shows the field without letting people edit it, or leaves it out of the forms. |
| `saveOptions.trim` | Removes spaces around the text before it's checked. |
| `saveOptions.validate` | A function that returns `{ error }` for a value you refuse. TypeScript only. |
| `saveOptions.transform` | A function that returns the value to save instead. TypeScript only. |

</details>

<details>
<summary><b>Rules</b>: limits, patterns and formats that work in JSON</summary>

| `saveOptions` | For | Example | Message |
| --- | --- | --- | --- |
| `min`, `max` | numbers | `"min": 0` | Price must be at least 0 |
| `minLength`, `maxLength` | text | `"maxLength": 280` | Summary must be at most 280 characters long |
| `pattern` | text | `"pattern": "^[A-Z]{3}-\\d+$"` | Code must match the pattern ^[A-Z]{3}-\d+$ |
| `patternMessage` | text with a `pattern` | `"patternMessage": "Use a code like ABC-123"` | Use a code like ABC-123 |
| `format` | text | `"format": "email"` | Email must be an email address, such as ada@example.com |
| | | `"format": "url"` | Website must be a web address, such as https://example.com |

The API, the forms and the AI tools apply them all, and the API docs and `/llms.txt` describe them.

</details>

The [entity reference](docs/entities.md) explains each of them, with examples.

## Tools for AI agents

AdminX has two [MCP](https://modelcontextprotocol.io) servers. One works with your records, the other with your data model. They work with Claude Code, Cursor, VS Code and any other MCP client.

### Let an agent work with your data

Your app serves tools for its records at `/mcp`. Connect Claude Code while it runs:

```sh
claude mcp add --transport http adminx http://localhost:8080/mcp
```

| Tool | What it does | What it takes |
| --- | --- | --- |
| `describe_entities` | Lists every entity with its fields, types, rules, relations, filters and tools. Agents call it first. | nothing |
| `products_list` | Finds records | `where`, `search`, `sort`, `limit`, `offset` |
| `products_aggregate` | Counts records, and sums, averages or finds the lowest and highest values, in groups or by year, quarter, month, week or day | `where`, `search`, `groupBy`, `sum`, `avg`, `min`, `max`, `sort`, `limit`, `timeZone` |
| `products_get` | Gets one record | `id` |
| `products_create` | Creates a record | the record's fields |
| `products_update` | Changes some fields of a record | `id`, `changes` |
| `products_delete` | Deletes a record | `id` |

Every entity gets the last six, named after its table. Ask *"Which products are out of stock?"* and the agent calls `products_list` with `{ "where": { "in_stock": false } }`. When an entity [refers to others](#connect-your-data), its first three tools take `include` too, so `orders_list` can return each order's customer in the same call.

Ask it to add a sofa for -5 dollars, and AdminX answers with what to correct:

> Input validation error: Invalid arguments for tool products_create: price: Price must be at least 0, category: Invalid enum value. Expected 'furniture' | 'lighting' | 'accessories', received 'sofas'

The server also offers two resources: `adminx://openapi.json`, the API's OpenAPI document, and `adminx://entities/{table}`, an entity's whole definition. The tools that change or delete records say so, which lets your client ask you first. The [MCP guide](docs/mcp.md) covers every argument.

### Let an agent build your app

The builder is a second server, which runs on your machine. Add it in your project's folder:

```sh
claude mcp add adminx-builder -- npx adminx mcp
```

Then ask for what you need, such as *"Add patients, doctors and appointments for a small clinic."* The agent has four tools:

| Tool | What it does |
| --- | --- |
| `describe_project` | Lists the entities, the file each is defined in, and any problems in them |
| `get_entity` | Returns one entity's whole definition, to edit |
| `preview_entities` | Checks new or changed definitions, and returns the SQL, the endpoints, the pages and the tools they would add. Writes nothing. |
| `apply_preview` | Writes the definitions of a preview, once you approve |

AdminX asks you before it writes, with a question it composes from the definitions themselves:

> - Create entities/patients.json, table "patients": id, name, born_on, created_at, updated_at.
> - Create entities/doctors.json, table "doctors": id, name, specialty, created_at, updated_at.
> - Create entities/appointments.json, table "appointments": id, patient_id → patients (deleted together), doctor_id → doctors, starts_at, status, created_at, updated_at.

Accept, and `adminx dev` serves all three right away. What changed in your project is one JSON file per entity, to review and commit.

Later, ask for *"a phone number for patients"* the same way. The agent changes the definition, then shows you what [`adminx migrate`](#change-it-later) would do to the table, and runs it once you agree. The patients you have stay. The [builder guide](docs/builder.md) explains the approval and its limits.

<details>
<summary><b>Connect Cursor, VS Code or another client</b></summary>

The admin panel's **Connect an AI client** page shows the settings for `/mcp` with your server's address filled in.

**Claude Code, for everyone on the project** (`.mcp.json`):

```json
{
  "mcpServers": {
    "adminx": { "type": "http", "url": "http://localhost:8080/mcp" },
    "adminx-builder": { "command": "npx", "args": ["adminx", "mcp"] }
  }
}
```

**Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "adminx": { "url": "http://localhost:8080/mcp" },
    "adminx-builder": { "command": "npx", "args": ["adminx", "mcp"] }
  }
}
```

**VS Code** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "adminx": { "type": "http", "url": "http://localhost:8080/mcp" },
    "adminx-builder": { "type": "stdio", "command": "npx", "args": ["adminx", "mcp"] }
  }
}
```

**Any other client:** use the `/mcp` URL with the Streamable HTTP transport, and `npx adminx mcp` as a local (stdio) server. The client has to start the builder in your project's folder. If it doesn't, name the config file: `npx --prefix /path/to/project adminx mcp --config /path/to/project/adminx.config.ts`.

</details>

### More for agents

- **`/llms.txt`** summarizes your API in Markdown, in the [llms.txt](https://llmstxt.org) format: every entity with its fields, rules and filters.
- **The OpenAPI document** names each operation after its MCP tool, such as `products_list`, so generated clients and agents use the same names.
- **`npx adminx check`** gives a coding agent every mistake in a definition, with the fix, in one pass.
- **`entity.schema.json`**, the definition format's JSON Schema, comes with the package.
- **`AGENTS.md`** comes with every project that `npm create adminx` makes, and tells coding agents how to add an entity. This repository [has one too](AGENTS.md), with a `/add-entity` command for Claude Code.

[AdminX and AI agents](docs/ai.md) explains the principles behind this and what's next.

## The REST API

| Method | Endpoint | What it does |
| --- | --- | --- |
| `GET` | `/api/products` | Lists records a page at a time, with filters, sorting and search |
| `GET` | `/api/products/aggregate` | Counts, sums and averages records in groups |
| `GET` | `/api/products/export` | Downloads the matching records [as CSV](#export-and-import-csv) |
| `GET` | `/api/products/:id` | Gets one record |
| `POST` | `/api/products` | Creates a record (201) |
| `POST` | `/api/products/import` | Creates or updates records [from a CSV file](#export-and-import-csv) |
| `PATCH` | `/api/products/:id` | Changes some fields of a record |
| `DELETE` | `/api/products/:id` | Deletes a record |

```sh
curl -X POST http://localhost:8080/api/products \
  -H 'Content-Type: application/json' \
  -d '{"name": "Arc lamp", "price": 129, "category": "lighting", "in_stock": true}'
```

```json
{
  "success": true,
  "message": "Record created",
  "responseObject": {
    "id": "d9de17bd-a517-4919-9102-08bcf190840a",
    "name": "Arc lamp",
    "price": 129,
    "category": "lighting",
    "tags": null,
    "in_stock": true,
    "released_on": null,
    "created_at": "2026-12-23T20:57:15.856214Z",
    "updated_at": "2026-12-23T20:57:15.856214Z"
  },
  "statusCode": 201
}
```

### Find records

```http
GET /api/products?category=lighting&price[lt]=150&search=lamp&sort=-price&page=1&pageSize=25
```

| Parameter | What it does |
| --- | --- |
| `category=lighting` | Keeps the records whose column has this value |
| `price[lt]=150` | Compares a column another way, with one of the operators below |
| `search` | Keeps the records with this text in any text column, ignoring case |
| `sort` | Sorts by up to five columns, separated by commas. `-price` sorts from high to low. |
| `include` | Adds the [records that each one refers to](#connect-your-data), as in `/api/orders?include=customer`. It works for a single record too. |
| `page`, `pageSize` | Returns this page, with 25 records unless you ask for up to 100. The response has the `total`. |

| Operator | Keeps the records whose column | For |
| --- | --- | --- |
| `eq`, `ne` | equals the value, or doesn't | every type but `jsonb` |
| `gt`, `gte`, `lt`, `lte` | is greater, at least, less, or at most the value | numbers and dates |
| `in` | is one of the values, separated by commas | every type but `boolean` and `jsonb` |
| `contains` | contains the text, ignoring case | text |
| `has` | includes all of the options | multi-select |
| `null` | is empty (`true`) or isn't (`false`) | nullable columns |

### Count and total them

`/aggregate` takes the same filters and search, and answers with one row per group. `groupBy` takes up to three columns, and dates by `year`, `quarter`, `month`, `week` or `day`. `sum`, `avg`, `min` and `max` take columns, `sort` orders the groups, `limit` caps them, and `include` adds the record that a grouped column refers to. `timeZone=Asia/Kathmandu` counts the days and other periods of `timestamptz` columns in that time zone:

```http
GET /api/orders/aggregate?groupBy=status&sum=total&sort=-count
```

```json
{
  "success": true,
  "message": "Records aggregated",
  "responseObject": {
    "groups": [
      { "group": { "status": "delivered" }, "count": 21, "sum": { "total": 8649 } },
      { "group": { "status": "shipped" }, "count": 13, "sum": { "total": 4591 } },
      { "group": { "status": "paid" }, "count": 7, "sum": { "total": 2981 } },
      { "group": { "status": "refunded" }, "count": 7, "sum": { "total": 1890 } }
    ],
    "hasMore": false
  },
  "statusCode": 200
}
```

### Export and import CSV

`/export` takes the same filters, search and sort as the list, and returns every matching record. `/import` creates a record for each row of a file, with the same rules as a single one:

```sh
curl -o lamps.csv 'http://localhost:8080/api/products/export?category=lighting&sort=-price'
curl -X POST http://localhost:8080/api/products/import \
  -H 'Content-Type: text/csv' --data-binary @new-products.csv
```

All of the file is imported, or nothing is. Then the answer says which rows to correct:

> Nothing was imported. Row 2, price: Expected a number, such as 1234.5; Row 3, price: Price must be at least 0

To change many records at once, export them, edit the file in a spreadsheet, and import it with `?existing=update`. The buttons on each list page do the same:

<p align="center"><img src="docs/images/import.webp" alt="The dialog for importing products, which lists what's wrong in rows 2 and 3 of the file" width="70%"></p>

### Errors say what to fix

A 400 names every problem at once, and `errors` tells a form which input each one belongs to:

```json
{
  "success": false,
  "message": "Invalid input: price: Price must be at least 0; in_stock: Required",
  "responseObject": {
    "errors": [
      { "in": "body", "path": ["price"], "message": "Price must be at least 0" },
      { "in": "body", "path": ["in_stock"], "message": "Required" }
    ]
  },
  "statusCode": 400
}
```

A repeated `unique` value gets a 409, and so does a reference to a record that doesn't exist. An unknown id gets a 404, and a client that sends too many requests a 429. The [API guide](docs/api.md) lists every status, parameter and message.

### API docs

Swagger UI is at `/api-docs`, and the OpenAPI 3.0 document at `/api-docs/openapi.json`. `adminx generate openapi` writes the document to a file, for client generators, and `adminx generate docs` writes a static site with Swagger UI and a Markdown reference.

## The CLI

| Command | What it does |
| --- | --- |
| `adminx init` | Adds `adminx.config.ts`, an example entity and a `.env` to your project |
| `adminx pull [table...]` | Writes the definitions of [tables that your database has already](#start-from-a-database-you-have) |
| `adminx dev` | Runs the server, and restarts it when a file changes |
| `adminx start` | Runs the server, for production |
| `adminx migrate` | [Changes the tables](#change-it-later) to match the definitions, after you confirm |
| `adminx check` | Finds every mistake in the definitions, and lists what will be served. Needs no database. |
| `adminx generate openapi` | Writes the OpenAPI document (`openapi.json`) |
| `adminx generate docs` | Writes a static API docs site (`api-docs/`) |
| `adminx generate sql` | Prints the SQL that creates the tables, for your own migration tool |
| `adminx mcp` | Runs the [builder](#let-an-agent-build-your-app), for your MCP client |

| Option | For | What it does |
| --- | --- | --- |
| `-c`, `--config <file>` | all but `init` | Loads this config instead of `adminx.config.*` in the current folder |
| `--env-file <file>` | all but `init` | Loads environment variables from this file instead of `.env` |
| `-p`, `--port <port>` | `dev`, `start` | Listens on this port instead of `PORT` or 8080 |
| `-H`, `--host <host>` | `dev`, `start` | Listens on this host instead of `HOST` or `localhost`. Use `0.0.0.0` in a container. |
| `-o`, `--out <path>` | `generate`, `migrate` | Writes to this path. For `openapi`, `-` prints the document instead. `migrate` writes its SQL there and changes nothing. |
| `--force` | `init` | Replaces files that exist |
| `--js` | `init`, `pull` | Writes JavaScript instead of TypeScript. For `pull`, that's the config, if there's none yet. |
| `--dry-run` | `migrate`, `pull` | Prints the SQL and changes nothing, or prints the definitions and writes nothing |
| `--rename <table.old=new>` | `migrate` | Renames a column and keeps its values |
| `--fill <table.column=value>` | `migrate` | Gives this value to the rows without one, in a column that's new or becomes required |
| `--drop <table.column>` | `migrate` | Deletes a column and its values |
| `--yes` | `migrate`, `mcp` | Changes the tables, or writes entities, without asking you first |
| `-h`, `--help` | | Shows the commands and options |
| `-v`, `--version` | | Shows the version |

The [CLI reference](docs/cli.md) has the details.

## Use it in an Express app

`adminx()` returns Express middleware. Mount it at the root or under any path, with your own middleware in front. Your other routes keep working.

```ts
import express from "express";
import { adminx } from "adminxjs";
import config from "./adminx.config.js";

const app = express();
const admin = adminx(config);

// Your own authentication first, then AdminX: /internal/admin, /internal/api, /internal/api-docs, ...
app.use("/internal", requireStaff, admin);
await admin.ready(); // optional: creates the tables now, or fails if it can't
app.listen(3000);
```

- It works with Express 4 and 5, from ESM and CommonJS, whatever body parsers your app uses.
- It can share your app's `pg` pool: pass it as `database`. AdminX never closes a pool it didn't open.
- `await admin.close()` closes the connections it did open.
- `startServer(config)` runs AdminX's own server from code, as `adminx start` does.

## Configuration

`adminx.config.ts` holds one object, and only `entities` is required:

```ts
import { defineConfig } from "adminxjs";

export default defineConfig({
  entities: ["./entities"],
  database: process.env.DATABASE_URL,
  admin: { title: "Shop admin" },
  docs: { title: "Shop API", version: "2.1.0" },
  mcp: { allowedHosts: ["localhost", "admin.example.com"] },
});
```

<details>
<summary><b>Every option</b></summary>

| Option | Default | What it does |
| --- | --- | --- |
| `entities` | | The entities: from `defineEntity`, plain objects, JSON files, or folders of them |
| `database` | `DATABASE_URL` | A connection string, `pg` pool options, or a pool your app already has |
| `syncTables` | `true` | Creates missing tables and indexes at startup, and logs which tables need `adminx migrate`. `false` leaves the schema to your migration tool. |
| `api.path` | `"/api"` | Where the REST API is |
| `api.bodyLimit` | `"100kb"` | The largest request body, for the API and MCP |
| `api.importLimit` | `"10mb"` | The largest CSV file to import |
| `docs` | on | The API docs. `false` turns them off, as it does for the parts below. |
| `docs.path` | `"/api-docs"` | Where they are |
| `docs.title`, `docs.version`, `docs.description` | `"AdminX API"`, `"1.0.0"` | What they say about your API |
| `docs.contentSecurityPolicy` | the docs' own | More sources for the docs' Content Security Policy, or `false` to send none |
| `admin` | on | The admin panel |
| `admin.path` | `"/admin"` | Where it is |
| `admin.title` | `"AdminX"` | The title in the sidebar and the browser tab |
| `admin.contentSecurityPolicy` | the panel's own | More sources for the panel's Content Security Policy, or `false` to send none |
| `mcp` | on | The MCP endpoint |
| `mcp.path` | `"/mcp"` | Where it is |
| `mcp.allowedHosts` | `localhost` | The host names it answers to. Add the one your server is reached under. |
| `llmsTxt`, `llmsTxt.path` | `"/llms.txt"` | The API summary for language models |
| `health`, `health.path` | `"/health-check"` | The health check, which answers 503 when the database can't be reached |
| `logger` | the console | An object with `info`, `warn` and `error`, such as a pino logger, or `false` |
| `exposeErrors` | not in production | Puts the database's error message in 500 responses |

</details>

<details>
<summary><b>The standalone server</b>: what <code>adminx dev</code> and <code>adminx start</code> add</summary>

These options go in `server`. They do nothing when you mount AdminX in your own app.

| Option | Default | What it does |
| --- | --- | --- |
| `server.port`, `server.host` | `PORT` or 8080, `HOST` or `localhost` | Where it listens |
| `server.cors` | none | Origins that browsers may call the API from, such as `["https://app.example.com"]`, or `"*"` |
| `server.rateLimit` | 1000 requests a minute | `{ windowMs, limit }` for each IP address, or `false` |
| `server.trustProxy` | `"loopback"` | The proxies whose word it takes for a client's IP address, as Express's `trust proxy` |
| `server.requestLog` | `true` | Logs a line per request: method, URL, status, time and request id |

It also sets [Helmet](https://helmetjs.github.io/) security headers, and sends `/` to the admin panel.

</details>

<details>
<summary><b>Environment variables</b></summary>

The CLI loads them from `.env` in the current folder, if there is one. The config wins over them.

| Variable | What it sets |
| --- | --- |
| `DATABASE_URL` | The database |
| `PORT`, `HOST` | Where the server listens. Set `HOST` to `0.0.0.0` in a container. |
| `CORS_ORIGIN` | Origins that browsers may call the API from, separated by commas, or `*` |
| `MCP_ALLOWED_HOSTS` | The host names `/mcp` answers to, separated by commas |
| `NODE_ENV` | `production` keeps the database's error messages out of responses |

</details>

The [configuration guide](docs/configuration.md) explains each option, and running behind a proxy.

## Security

**There's no login yet** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach AdminX can read and change every record, in the panel, over the API and over MCP. The server listens only on `localhost` until you change that. Before others can reach it, [mount it in your app](#use-it-in-an-express-app) behind your own authentication, or put a proxy that asks for a login in front of it.

What it does for you today:

- **SQL:** values are always bound as parameters, and table and column names come only from your definitions.
- **Input:** every request and every tool call is checked against the definition before any SQL runs. Bodies over 100 kB are refused, and CSV files over 10 MB.
- **Other websites:** `/mcp` answers only to the hosts you allow, which stops DNS rebinding. The admin panel runs only its own scripts and can't be framed by another site. CORS is off until you turn it on.
- **Overuse:** the standalone server limits each IP address to 1000 requests a minute.
- **Leaks:** responses hold only the columns that a definition has. In production, a 500 doesn't include the database's message, and request headers are never logged.
- **Spreadsheets:** an exported file can't run formulas that somebody stored in a record.

Please report vulnerabilities privately, as the [security policy](SECURITY.md) describes.

## What's next

- **Fields that hold several records** ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)), such as a student's courses. Until then, that takes [an entity for the links](docs/entities.md#kinds-of-relations).
- **Authentication and roles** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)), for the panel, the API and MCP.

The [roadmap](ROADMAP.md) lists everything by milestone, and the [changelog](CHANGELOG.md) what's done.

## Documentation

| Guide | What's in it |
| --- | --- |
| [Entity definitions](docs/entities.md) | Every option, column type, rule, relation and default |
| [Use a database you already have](docs/existing-database.md) | What `adminx pull` writes, leaves out and skips |
| [Migrations](docs/migrations.md) | Changing tables that have data, in development and in a deployment |
| [Generated API](docs/api.md) | Endpoints, filters, related records, aggregates, CSV, responses and errors |
| [MCP server](docs/mcp.md) | The tools for your data, their arguments and results |
| [Builder MCP server](docs/builder.md) | Letting an agent add and change entities |
| [CLI](docs/cli.md) | Every command and option |
| [Configuration](docs/configuration.md) | The config, the database, Express, and running behind a proxy |
| [Deployment](docs/deployment.md) | The Docker image, environment variables, the health check and reverse proxies |
| [AdminX and AI agents](docs/ai.md) | What agents can do, and the principles behind it |
| [Architecture](docs/architecture.md) | How a definition becomes a table, routes and pages |

<!-- not-on-npm -->
## Develop AdminX

This repository is a pnpm workspace. [Set it up](#try-it-from-this-repository) as above, and `pnpm dev` runs AdminX from source with hot reload.

| Path | What's there |
| --- | --- |
| [`packages/adminx/`](packages/adminx/) | The `adminxjs` package: the middleware, the CLI, SQL, schemas, OpenAPI and MCP ([guide](packages/adminx/GUIDE.md)) |
| [`packages/admin-ui/`](packages/admin-ui/) | The admin panel, a Vite and React app that's built into the package ([guide](packages/admin-ui/README.md)) |
| [`playground/`](playground/) | The project `pnpm dev` runs, with sample entities |
| [`create-adminx/`](create-adminx/) | `npm create adminx` |
| [`e2e/`](e2e/) | Browser tests, and the shop in this README's pictures |
| [`docs/`](docs/) | The guides |
| [`AGENTS.md`](AGENTS.md) | Instructions for AI coding agents |

`pnpm check` lints, type-checks, tests and builds everything, as CI does.

<!-- /not-on-npm -->
## Contributing

Bug reports, ideas and pull requests are welcome. The [contributing guide](CONTRIBUTING.md) gets you set up, and the [good first issues](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/good%20first%20issue) are a place to start. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © Dilli Raj Timalsina
