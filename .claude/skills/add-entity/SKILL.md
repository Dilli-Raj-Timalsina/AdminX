---
name: add-entity
description: Add an entity (a data model) to AdminX end to end, from a plain-language description, then check that its table, REST API, OpenAPI docs, MCP tools and admin pages work. Use when asked to add, create or scaffold a model, entity, table, resource or CRUD API in this repository or in a project that uses adminxjs, such as "add products with a name, price and stock count".
argument-hint: "<what the entity stores, e.g. products with a name, a price and a stock count>"
---

# Add an entity

Turn a description into a working AdminX entity: a Postgres table, six REST endpoints, Swagger docs, MCP tools and admin pages.

Request: $ARGUMENTS

If the request is empty, ask what the entity should store, then continue.

## 1. Design it

Find where the entities are registered: the `adminx.config.ts` (or `.js`, `.mjs`) of the project, or an `adminx({ entities })` call. In the AdminX repository it's [`playground/adminx.config.ts`](../../../playground/adminx.config.ts), with the definitions in `playground/entities/`. Read it, one or two existing definitions, and, in the AdminX repository, "Add an entity" in [AGENTS.md](../../../AGENTS.md). Then decide:

- **Key and table name:** plural, such as `products` or `blogPosts`; the table is its snake_case form. Check the config so it isn't already taken.
- **Names:** a one-line `display.description`. AdminX derives `display.pluralName` and `singularName` from the key; set them only when the guess is wrong, such as "People" and "Person".
- **Timestamps:** `dbConfig.timestamps: true`, unless the user says the rows don't need them.
- **Fields:** one field per piece of data, each with a key (camelCase or snake_case) and a column type. AdminX adds the `id` uuid primary key, the snake_case column names, the labels and the input types. Don't name a column `page`, `sort`, `search`, `include`, `limit`, `sum`, `avg`, `min`, `max` or `timeZone`, which are list and aggregate parameters.

Infer what the domain obviously needs, and no more:

| The request mentions | Use |
| --- | --- |
| an email | `varchar`, `unique: true`, `saveOptions` with `trim: true` and `format: "email"` |
| a website or link | `text`, `saveOptions` with `trim: true` and `format: "url"` |
| a name, title or label | `varchar`, `required: true`, `saveOptions.trim` |
| a price or amount | `float`, `saveOptions.min: 0` |
| a count or quantity | `integer`, `saveOptions.min: 0` |
| a rating, score or percentage | `smallint`, or `float` with decimals, with `saveOptions.min` and `max` |
| a code with a fixed form, such as a SKU | `varchar`, `unique: true`, `saveOptions` with `pattern` and a `patternMessage` that shows an example |
| a status, type or category with known values | `varchar` with `inputOptions.selectOptions`, which makes it a select, and `dbConfig.default` set to the value a new record starts with, such as `"todo"` |
| tags, formats or other choices where several apply | `jsonb` with `selectOptions`, which makes it a multi-select |
| a flag such as active or published | `boolean`, with `dbConfig.default` set to `true` or `false` |
| a description, body or notes | `text`, `nullable: true` unless it's essential |
| a date or time | `date`, or `timestamptz` for a moment in time, `nullable: true` unless it's essential |
| a record of another entity, such as a post's author | a `uuid` field keyed `<entity>Id`, with `references` set to that entity's key, such as `"users"`. Add `onDelete: "cascade"` when it can't exist without that record, such as an order's lines, or `nullable: true` and `onDelete: "set-null"` when it can. If there's no such entity yet, add it too. |
| many of each other, such as students and courses | an entity for the links, such as `enrollments`, with a field like that for each of the two, and a unique index on both in `dbConfig.indexes` |

When the request is ambiguous, for example about which values a status takes, choose sensible defaults and list them in your report instead of stopping. Ask first only when a wrong guess would destroy data, such as changing a table that already holds rows.

## 2. Write the files

**As JSON**, when `entities` in the config lists a folder, such as `"./entities"`, and no field needs a function. One new file in that folder is all it takes, `<table>.json`:

```json
{
  "$schema": "../node_modules/adminxjs/entity.schema.json",
  "key": "tasks",
  "dbConfig": { "timestamps": true },
  "display": { "description": "Work to do" },
  "fields": [
    {
      "key": "title",
      "dbConfig": { "type": "varchar" },
      "inputOptions": { "required": true },
      "saveOptions": { "trim": true }
    },
    { "key": "dueOn", "dbConfig": { "type": "date", "nullable": true } }
  ]
}
```

`$schema` is the path from the file to `node_modules/adminxjs/entity.schema.json`, which describes every option.

**As TypeScript** otherwise: when a field needs `saveOptions.validate` or `transform`, or the project keeps its definitions in code.

1. A new file next to the existing definitions, such as `entities/<singular-name>.ts` (in the AdminX repository, `playground/entities/<singular-name>-entity.ts`), that exports the entity, named like the existing ones:

   ```ts
   import { defineEntity } from "adminxjs";

   export const TaskEntity = defineEntity({
     key: "tasks",
     dbConfig: { timestamps: true },
     display: { description: "Work to do" },
     fields: [
       { key: "title", dbConfig: { type: "varchar" }, inputOptions: { required: true }, saveOptions: { trim: true } },
       { key: "dueOn", dbConfig: { type: "date", nullable: true } },
     ],
   });
   ```

2. The config: import it, with the same import style as the others, and append it to `entities`.

## 3. Check it

1. Validate the definitions without a database: `npx adminx check` in the project's folder (in the AdminX repository, `pnpm --filter @adminx/playground check-entities`). In the AdminX repository, also run `pnpm --filter @adminx/playground lint:fix`, then `pnpm check`. It lists every mistake, with its place and what to write instead. Fix them all.
2. Make sure AdminX is running on the new code:
   - `curl -sf localhost:8080/health-check` succeeds when it's up. `adminx dev` (and `pnpm dev` in the AdminX repository) restarts on save, so a running dev server has already restarted.
   - Otherwise start it with `npx adminx dev` (in the AdminX repository, `pnpm dev:api`, after `pnpm db:up` if Postgres isn't running). If the project mounts AdminX in its own server, start that the way the project does, and use its port and mount path below.
   - Its log should list the new table in `Database tables ready: …`. If it warns that the table doesn't match its definition, the table existed before. Run `npx adminx migrate --dry-run` (in the AdminX repository, `pnpm db:migrate --dry-run`), show the user what it would change, and run it with `--yes` instead only once they agree.
3. Exercise the API:
   - `curl -s localhost:8080/api/<table>` returns `"success":true`.
   - `POST` a realistic record and expect 201. `POST` one with a missing required field and expect 400 naming the field. A field that refers to another entity needs the id of one of its records, and any other id is a 409.
   - Delete the records you created, unless the user asked for sample data.
4. When the MCP server is connected, `describe_entities` lists the new entity and its `<table>_*` tools. Clients may need to reconnect to see new tools.

## 4. Report

Tell the user:

- the files you created and changed
- the endpoints under `/api/<table>`, Swagger UI at http://localhost:8080/api-docs, and the admin pages at http://localhost:8080/admin/<table>/list
- the MCP tools: `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`
- the assumptions you made about fields and allowed values
