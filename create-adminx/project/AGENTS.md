# AGENTS.md

Instructions for AI coding agents working in this project.

This project uses [AdminX](https://github.com/Dilli-Raj-Timalsina/AdminX) {{adminxVersion}}, the `adminxjs` package. It turns each entity definition in `entities/` into a Postgres table, a validated REST API, OpenAPI docs, MCP tools and an admin panel. Most requests here are some form of "add a model" or "change a model": follow [Add an entity](#add-an-entity).

## Commands

| Command | Use it to |
| --- | --- |
| `{{run}} db:up` | Start Postgres 17 on localhost:5433 (needs Docker). `.env` holds `DATABASE_URL`. |
| `{{run}} dev` | Run AdminX on http://localhost:8080, restarting when a file changes |
| `{{run}} check` | Check the entity definitions without a database, then type-check. It lists every mistake and how to fix it. Run it before you finish. |
| `npx adminx migrate --dry-run` | Print the SQL that would change the tables to match the entities. It changes nothing. |
| `{{run}} db:reset` | Delete the database's data and start fresh |

## Add an entity

If you have the tools of the `adminx-builder` MCP server, use them in place of steps 1 and 2: `preview_entities` checks the definitions and shows what they would do, and `apply_preview` writes them once the person approves.

1. **Define it.** Create `entities/<table>.json`:

   ```json
   {
     "$schema": "../node_modules/adminxjs/entity.schema.json",
     "key": "customers",
     "dbConfig": { "timestamps": true },
     "display": { "description": "People who buy from us" },
     "fields": [
       {
         "key": "name",
         "dbConfig": { "type": "varchar" },
         "inputOptions": { "required": true },
         "saveOptions": { "trim": true }
       },
       {
         "key": "email",
         "dbConfig": { "type": "varchar", "unique": true },
         "saveOptions": { "trim": true, "format": "email" }
       },
       { "key": "bornOn", "dbConfig": { "type": "date", "nullable": true } }
     ]
   }
   ```

   AdminX adds the `id` uuid primary key, the table name (the key in snake_case), the column names (`bornOn` becomes `born_on`), labels and input types. Set them yourself only when the default is wrong. `adminx.config.ts` already lists the folder, as `"./entities"`, so there's nothing to register.
2. **Check it.** Run `{{run}} check`, and fix every problem it lists.
3. **Restart AdminX**, unless `{{run}} dev` is running: it restarts on save. It logs `Database tables ready: …` with the new table.

**Use TypeScript instead** when a field needs a function (`saveOptions.validate` or `transform`). It's the same object: export `defineEntity({ … })` from `entities/<name>.ts`, as `entities/products.ts` does, import it in `adminx.config.ts` with a `.js` extension, such as `import { customers } from "./entities/customers.js";`, and add it to `entities`.

### Rules for definitions

- **Names:** `key` is the plural table name, such as `blog_posts` or `blogPosts`. Names use letters, digits and underscores, and appear in URLs (`/api/<table>`) and tool names (`<table>_list`). Avoid the column names `page`, `sort`, `search`, `include`, `limit`, `sum`, `avg`, `min` and `max`: the list and aggregate endpoints use them as parameters.
- **Types:** pick `dbConfig.type`: `varchar` (short text, at most 255 characters), `text`, `boolean`, `integer`, `float`, `date`, `timestamptz`, `uuid` (another record's id, see Relations) or `jsonb`. A `varchar` with `inputOptions.selectOptions: [{ label, value }]` is a select; a `jsonb` with `selectOptions` is a multi-select, which holds any number of them.
- **Required or optional:** every column is required on create unless it's `nullable: true` or has a `default`, such as `"default": "new"` in `dbConfig` for a status, or `false` for a yes or no. Add `inputOptions.required: true` to text that mustn't be empty.
- **Column options:** `unique: true` for values that must not repeat (duplicates get 409), and `indexed: true` for columns that are often filtered.
- **Rules**, in `saveOptions`: `trim: true` for typed text, `min` and `max` for numbers, and for text `minLength`, `maxLength`, `format: "email"` or `"url"`, and `pattern` with a `patternMessage`. Only for anything else, and only in TypeScript, `validate: (value) => (bad ? { error: "message" } : undefined)`.
- **Timestamps:** `dbConfig: { timestamps: true }` adds `created_at` and `updated_at`, which the database fills in.
- **Relations:** a field that holds the id of another entity's record names that entity's key in `references`: `{ "key": "customerId", "dbConfig": { "type": "uuid", "references": "customers" } }`. The column becomes a foreign key, forms list the customers by name, and `?include=customer` returns the record. `onDelete` says what happens to this record when that one is deleted: `"restrict"`, the default, refuses to delete it; `"cascade"` deletes this one too; `"set-null"` empties the column, which has to be `nullable`. For many-to-many, add an entity for the links, with two such fields and a unique index on both in `dbConfig.indexes`.
- **Changing an existing entity** doesn't change its table until you migrate it. Run `npx adminx migrate --dry-run` and show the user what it would change. Once they agree, run `npx adminx migrate --yes`. When a change needs a decision, the output says which option to add: `--rename` for a field with a new name, `--fill` for what existing rows get in a required column. Never use `--drop`, drop a table or run `{{run}} db:reset` without asking first: that deletes data. The [migrations guide]({{docsUrl}}/migrations.md) has the details.

The [entity reference]({{docsUrl}}/entities.md) documents every option.

## Check your work

1. `{{run}} check` passes.
2. With AdminX running, `curl -s localhost:8080/api/<table>` returns `{"success":true,…}`.
3. A valid `POST /api/<table>` returns 201, and an invalid one returns 400 with a message naming each bad field.
4. http://localhost:8080/admin lists the entity, and its form has an input for every field that isn't read-only.

## Use the running app

The MCP endpoint exposes every entity as tools, which is handy for seeding and checking data. With Claude Code:

```sh
claude mcp add --transport http {{projectName}} http://localhost:8080/mcp
```

Call `describe_entities` to see the data model, then `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`. The [MCP guide]({{docsUrl}}/mcp.md) has the details.
