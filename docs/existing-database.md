# Use a database you already have

`adminx pull` reads the tables of a Postgres database and writes an entity definition for each. You get a REST API, API docs, an admin panel and AI tools for data that's there already, without writing the definitions yourself. It only reads the database, and changes nothing in it.

- [Pull the tables](#pull-the-tables)
- [What it writes](#what-it-writes)
- [What it leaves out](#what-it-leaves-out)
- [Tables it skips](#tables-it-skips)
- [Before you share it](#before-you-share-it)
- [When the database changes](#when-the-database-changes)
- [Another schema](#another-schema)

## Pull the tables

In a new folder, or in the project whose database it is, install AdminX and give it the database's URL:

```sh
npm install adminxjs
echo 'DATABASE_URL=postgres://user:password@localhost:5432/shop' >> .env
npx adminx pull
```

```text
Read 5 tables of public on localhost:5432/shop:

  + entities/customers.json 4 fields
      Left out password_hash: it looks like a secret. Add it to the fields if it isn't one.
      AdminX can change its rows but not add any, because a new one needs a value for password_hash.
      The table differs from what AdminX would make. `adminx migrate` would let password_hash be empty in new rows, because the definition doesn't have it.
  + entities/orders.json 6 fields
  + entities/products.json 3 fields
  - order_items: skipped, because its primary key is order_id and product_id together, and AdminX needs one of a single column
  - schema_migrations: skipped, because another tool keeps track of its migrations in it

  + adminx.config.ts
```

Look through the definitions, then run `npx adminx dev` and open http://localhost:8080/admin.

| To | Run |
| --- | --- |
| pull only some tables | `npx adminx pull customers orders` |
| see the definitions without writing them | `npx adminx pull --dry-run` |
| get an `adminx.config.mjs` instead of `adminx.config.ts` | `npx adminx pull --js` |

A project that has an `adminx.config.*` keeps it. The definitions go into the folder that its `entities` list, such as `"./entities"`, and tables that the project has a definition for are left alone. `pull` never overwrites a file.

If the project has no config yet, `pull` writes one with [`syncTables: false`](configuration.md#options), so AdminX creates nothing in your database when it starts. Remove that line if you want it to create the tables of entities that you add.

## What it writes

A definition says only what AdminX wouldn't work out by itself. This is `entities/orders.json` from the example:

```json
{
  "$schema": "../node_modules/adminxjs/entity.schema.json",
  "key": "orders",
  "fields": [
    { "key": "id", "dbConfig": { "type": "integer" } },
    {
      "key": "customer_id",
      "dbConfig": { "type": "integer", "references": "customers", "onDelete": "cascade" }
    },
    {
      "key": "status",
      "dbConfig": { "type": "varchar" },
      "inputOptions": {
        "selectOptions": [
          { "label": "New", "value": "new" },
          { "label": "Paid", "value": "paid" },
          { "label": "Shipped", "value": "shipped" }
        ]
      }
    },
    { "key": "total", "dbConfig": { "type": "float" } },
    { "key": "note", "dbConfig": { "type": "text", "nullable": true } },
    { "key": "created_at", "dbConfig": { "type": "timestamptz", "autoTimestamp": "create" } }
  ]
}
```

| In the database | In the definition |
| --- | --- |
| The primary key | The field `id`, whatever the column is called |
| A foreign key to another table's id | [`references`](entities.md#relations), with its `onDelete` |
| An enum type | A `select` with its values as options |
| `varchar(80)` | `varchar` with `maxLength: 80` |
| `NOT NULL`, or not | A required field, or a `nullable` one |
| Unique columns and indexes, except those with a condition or an expression | `unique`, `indexed` and `dbConfig.indexes` |
| A time that defaults to `now()` | [`autoTimestamp`](entities.md#timestamps), so people can't set it. It's `"update"` for names such as `updated_at`, and AdminX then sets the time on each update. |
| A default that's one fixed value, such as `'new'` or `0` | [`default`](entities.md#default-values) |
| Comments on tables and columns | The entity's description, and the fields' help texts |

Types that AdminX doesn't have become the closest one it does. The column in the database keeps its type:

| Column | Field | Good to know |
| --- | --- | --- |
| `bigint`, `numeric`, `real` | `float` | `bigint` and `numeric` values with more than 15 digits come back as text, because a JavaScript number would change them. |
| A `bigint` primary key, and foreign keys to one | `integer` | A table whose ids go past 2,147,483,647 is skipped. |
| `citext` | `text` | |
| `json` | `jsonb` | |
| `varchar` without a length, and with one over 255 | `text` | A length becomes the field's `maxLength`. |
| A domain | What its base type becomes | Postgres still checks the domain's own rules, and a value that breaks one gets a 400. |

Other defaults, such as `gen_random_uuid()` in a column that isn't the id, or a sequence, aren't part of a definition. They stay in the table, but a required column with one still needs a value from the API and the forms. So does a `unique` column with a fixed default.

The definitions are yours from then on. Add [labels, options and rules](entities.md) to them: nothing in the database depends on those.

## What it leaves out

Below each file, `pull` lists the columns that aren't in it, and why:

- **Secrets.** Text columns with names such as `password_hash`, `api_key`, `reset_token` or `secret` stay out of the panel, the API and the AI tools. It goes by the name, so look for others yourself, and add a field for a column that isn't secret after all.
- **Types without a counterpart**, such as arrays, `bytea`, `interval`, `inet` and `tsvector`.
- **Columns that Postgres always works out itself**, such as `GENERATED ALWAYS AS (…) STORED`.
- **Names that a definition can't have**, such as `first name`. Names use letters, digits and underscores.

API responses never hold a column that the definition doesn't have. If one that's left out is required and has no default, AdminX can change the table's rows but not add any, and `pull` says so.

A foreign key becomes a plain field with the ids in it when AdminX can't follow it, such as one to a table that was skipped, or to a column other than the id. `pull` says that too.

## Tables it skips

| Table | Why |
| --- | --- |
| Without a primary key, or with one of several columns | AdminX finds a record by one id. For a table of links such as `order_items`, that takes an `id` column of its own. |
| With a primary key that's a date, a decimal number or an enum, for example | An id can be a uuid, a whole number or text. |
| Whose primary key looks like a secret, such as `token` in a table of sessions | The id is in every URL and every response. |
| Where another tool keeps track of its migrations, such as `_prisma_migrations` | There's nothing in them to edit. Name the table, as in `npx adminx pull _prisma_migrations`, to pull it all the same. |
| That the database user may not read | Grant it `SELECT`. To change rows, it needs `INSERT`, `UPDATE` and `DELETE` too. |

Views, partitions of a table and the tables of extensions aren't listed at all.

If you name tables and one of them is skipped, the command writes the others and exits with 1.

## Before you share it

**AdminX has no sign-in of its own** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)), and it changes the rows of these tables. Everybody who can reach it can read and change them. It listens only on `localhost` until you change that. To let others use it, [mount it in your app](configuration.md#mounting-in-an-express-app) behind your own authentication.

Your app's own rules don't apply to changes made here. AdminX writes to the tables directly, so what your app does when it saves a record, such as sending an email or updating a total, doesn't happen. Constraints and triggers in the database still do their work.

Try it on a copy of the database first. To rule out changes, connect as a database user that has only the `SELECT` privilege: the panel still has its buttons, and saving or deleting something fails.

## When the database changes

Your app's migrations stay in charge of the tables, and the definitions follow them:

- **A new table:** run `npx adminx pull` again. It adds the tables that have no definition yet.
- **A changed table:** change its definition the same way. Or delete the file and pull again, if you haven't added anything to it that you want to keep.

When a table and its definition differ, [`npx adminx migrate --dry-run`](migrations.md) prints what AdminX would change in the table. Don't run it without `--dry-run` if another tool manages the schema.

## Another schema

AdminX uses the first schema in the connection's `search_path` that exists, which is `public` unless you change it. To use another one, add it to the URL:

```sh
DATABASE_URL='postgres://user:password@localhost:5432/shop?options=-csearch_path%3Dsales'
```

One AdminX serves one schema. References to tables in another one become plain fields.
