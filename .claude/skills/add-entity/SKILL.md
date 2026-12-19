---
name: add-entity
description: Add an entity (a data model) to AdminX end to end, from a plain-language description, then check that its table, REST API, OpenAPI docs, MCP tools and admin pages work. Use when asked to add, create or scaffold a model, entity, table, resource or CRUD API in this repository, such as "add products with a name, price and stock count".
argument-hint: "<what the entity stores, e.g. products with a name, a price and a stock count>"
---

# Add an entity

Turn a description into a working AdminX entity: a Postgres table, five REST endpoints, Swagger docs, MCP tools and admin pages.

Request: $ARGUMENTS

If the request is empty, ask what the entity should store, then continue.

## 1. Design it

Read "Add an entity" in [AGENTS.md](../../../AGENTS.md) and one existing definition, [`user-entity.ts`](../../../backend/src/api/crud/entity/user-entity.ts). Then decide:

- **Table name:** plural snake_case, such as `products` or `blog_posts`. Check `backend/src/common/constants/entity-list.ts` so it isn't already taken.
- **Names:** `display.singularName`, `display.pluralName` and a one-line `display.description`.
- **Fields:** an `id` uuid primary key, then one field per piece of data, each with a snake_case `columnName`, a column type and input type from the table in AGENTS.md, and a `label`.

Infer what the domain obviously needs, and no more:

| The request mentions | Use |
| --- | --- |
| an email | `varchar`, `unique: true`, `saveOptions.trim`, a `validate` that checks for `@` |
| a name, title or label | `varchar`, `required: true`, `saveOptions.trim` |
| a price, amount or rate | `float`, with a `validate` that rejects negative values |
| a count or quantity | `integer`, with a `validate` that rejects negative values |
| a status, type or category with known values | `varchar` with a `select` input and `selectOptions` |
| a flag such as active or published | `boolean` with a `checkbox` input |
| a description, body or notes | `text` with a `textarea` input, `nullable: true` unless it's essential |
| a date or time | `date`, or `timestamptz` for a moment in time, `nullable: true` unless it's essential |
| another entity, such as an author | a `uuid` column named `<entity>_id` with a `text` input; relations aren't implemented yet |

When the request is ambiguous, for example about which values a status takes, choose sensible defaults and list them in your report instead of stopping. Ask first only when a wrong guess would destroy data, such as changing a table that already holds rows.

## 2. Write the files

1. `backend/src/api/crud/entity/<singular-name>-entity.ts`, exporting `<SingularName>Entity: IEntity` with `import type { IEntity } from "@/types/entity";`. Follow the layout of `user-entity.ts`, and end with `relations: []`.
2. `backend/src/common/constants/entity-list.ts`: import it and append it to `entityList`.
3. `frontend/lib/store/<singular-name>-entity.ts`: the same object with the same import, then import it in `frontend/lib/store/entity-list.ts` and append it to `entityList`.

Keep the backend and frontend copies identical.

## 3. Check it

1. Run `pnpm --filter @adminx/backend lint:fix`, then `pnpm check`. Fix anything that fails.
2. Make sure the backend is running on the new code:
   - `curl -sf localhost:8080/health-check` succeeds when it's up. `pnpm dev` reloads on save, so a running dev server has already restarted.
   - Otherwise start it with `pnpm dev:backend`, after `pnpm db:up` if Postgres isn't running.
   - Its log should list the new table in `Database tables ready: …`. If it warns that the table lacks columns, the table existed before: tell the user, and drop it only with their agreement.
3. Exercise the API:
   - `curl -s localhost:8080/api/<table>` returns `"success":true`.
   - `POST` a realistic record and expect 201. `POST` one with a missing required field and expect 400 naming the field.
   - Delete the records you created, unless the user asked for sample data.
4. When the MCP server is connected, `describe_entities` lists the new entity and its `<table>_*` tools.

## 4. Report

Tell the user:

- the files you created and changed
- the endpoints under `/api/<table>`, Swagger UI at http://localhost:8080/api-docs, and the admin pages at http://localhost:3000/admin/<table>/list
- the MCP tools: `<table>_list`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`
- the assumptions you made about fields and allowed values
- that the admin create form can't render number, date or JSON inputs yet ([#10](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/10)), if the entity has any; such records can still be created through the API or the MCP tools
