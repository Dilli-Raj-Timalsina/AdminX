# Migrations

When you change an entity whose table already exists, `adminx migrate` changes the table to match. It compares the database with your definitions, shows you the SQL, and applies it once you agree. The rows stay, and so do their values.

- [Change a table](#change-a-table)
- [What only you can decide](#what-only-you-can-decide)
- [What it changes](#what-it-changes)
- [Default values](#default-values)
- [Type changes](#type-changes)
- [References to other tables](#references-to-other-tables)
- [In a deployment](#in-a-deployment)
- [With another migration tool](#with-another-migration-tool)
- [For AI agents](#for-ai-agents)
- [What it doesn't do](#what-it-doesnt-do)
- [Troubleshooting](#troubleshooting)

## Change a table

Say a clinic's database has patients, and now you want their phone numbers too. Add the field to the definition:

```json
{ "key": "phoneNumber", "dbConfig": { "type": "varchar", "nullable": true } }
```

Then run `migrate` in the project's folder:

```sh
npx adminx migrate
```

```text
patients
  + Add the column phone_number (VARCHAR(255))

  ALTER TABLE "patients" ADD COLUMN "phone_number" VARCHAR(255);

Apply this change to localhost:5432/clinic? (y/N) y
✓ Made 1 change on localhost:5432/clinic.
```

Either all the changes are made or none are: they run in one transaction. To see them without the question, use `npx adminx migrate --dry-run`, which prints the SQL and changes nothing.

You don't have to remember this step. When AdminX starts and a table doesn't match its definition, it says so in the log:

```text
Table "patients" doesn't match its definition. `npx adminx migrate` would add the column phone_number (VARCHAR(255)).
```

## What only you can decide

Some changes need an answer that isn't in the definition. Say the field is now called `phone`, and every patient has to have a `ward`:

```text
patients
  + Add the column phone (VARCHAR(255))
  x Add the column ward (VARCHAR(255) NOT NULL)
      It's required, and the 3 rows there have no value for it. Either:
      - give them one: --fill patients.ward=<value>
      - let it be empty: set nullable to true in its dbConfig
  Note: The definition doesn't have phone_number. It stays, with its values. To delete it: --drop patients.phone_number
  Note: If phone is a new name for phone_number, keep its values: --rename patients.phone_number=phone

Nothing was changed on localhost:5432/clinic: 1 change can't be made yet.
```

A change marked with `x` can't be made yet, and as long as there's one, nothing is changed. Give the answers as options:

```sh
npx adminx migrate --rename patients.phone_number=phone --fill patients.ward=General
```

```text
patients
  ~ Rename the column phone_number to phone
  + Add the column ward (VARCHAR(255) NOT NULL), with "General" in the rows there

  ALTER TABLE "patients" RENAME COLUMN "phone_number" TO "phone";
  ALTER TABLE "patients" ADD COLUMN "ward" VARCHAR(255);
  UPDATE "patients" SET "ward" = 'General' WHERE "ward" IS NULL;
  ALTER TABLE "patients" ALTER COLUMN "ward" SET NOT NULL;

Apply these 2 changes to localhost:5432/clinic? (y/N)
```

| Option | Use it when |
| --- | --- |
| `--rename table.old=new` | A field got another name, and its column should keep its values. Without it, a new and empty column is added next to the old one. |
| `--fill table.column=value` | A column is new and required, or becomes required, and there are rows without a value. They get this one. It has to follow the field's [rules](entities.md#validation-rules), as a value sent to the API does. |
| `--drop table.column` | You want to delete a column and its values. AdminX never does that by itself. |

Repeat an option to use it for more than one column. Put quotes around a value that has spaces or other characters your shell reads, such as `--fill 'patients.tags=["new"]'` for a list.

## What it changes

| In the definition | In the table |
| --- | --- |
| A new entity | The table is created. AdminX also does this when it starts. |
| A new field | The column is added. |
| A field is gone | The column stays, with its values. If it was required, new rows can now leave it empty. With a `default`, they still get that. |
| `nullable` | The column can be empty from now on, or becomes required. |
| `default` | New rows get another value when nobody gives them one. The rows that are there keep theirs. See [Default values](#default-values). |
| `type` | The column's type changes, and its values are converted. See [Type changes](#type-changes). |
| `unique` | The rule is added or removed. While rows repeat a value it can't be added, and `migrate` prints the query that finds them. |
| `indexed`, `dbConfig.indexes` | Missing indexes are created, as they are when AdminX starts. One that's no longer in the definition stays, and a note shows how to delete it. A unique one is deleted, because it would refuse rows that the definition allows. |
| `references`, `onDelete` | The column's foreign key is added or changed. One that's no longer in the definition stays, and a note shows how to remove it. See [References to other tables](#references-to-other-tables). |
| `autoTimestamp` | New rows get the current time, instead of the fixed default that the column had. The rows that are there keep their values, and those that have none get the current time when the column is required. |
| `dbConfig.timestamps` | `created_at` and `updated_at` are added, with the current time in the rows that are there. |
| Another `key` or `dbConfig.tableName` | There's a new, empty table, and the old one stays as it is. To give an entity another key and keep its table, set `dbConfig.tableName` to the table's name. |
| An entity is gone | The table stays, with its rows. |

Labels, inputs, descriptions and [rules](entities.md#rules) aren't stored in the table, so they need no migration.

Whatever AdminX didn't make stays as it is: other columns, constraints, triggers and indexes that you added yourself. When a column has a foreign key that its definition doesn't mention, a note says how to add it there, or how to remove it.

## Default values

A [`default`](entities.md#default-values) that's new or different in the definition changes only what rows get from now on:

```text
tasks
  ~ Give status the default 'open' in new rows instead of 'todo'::character varying

  ALTER TABLE "tasks" ALTER COLUMN "status" SET DEFAULT 'open';
```

The rows there get it in two cases: when the column is new, and when it becomes required and they have no value in it. `--fill` gives them another value instead.

A default that only the table has stays, since you or another tool may have set it. A note shows the SQL that removes it. That's also what happens when you delete `default` from a field, and until the table's default is gone, rows that something other than AdminX adds still get it.

## Type changes

A column's values are converted when that can be done without losing or guessing anything:

| From | To | How |
| --- | --- | --- |
| `char`, `varchar` | a longer text type | The value stays the same. |
| `smallint`, `integer` | a larger number type | The value stays the same. |
| text | a number, `boolean`, `uuid`, `date` or `jsonb` | The value is read as the new type. Empty text becomes no value, or the current time in a required `date` with `autoTimestamp`. Dates have to be written like `2025-01-31`. |
| text | a list of options (`jsonb` with `selectOptions`) | The value becomes a list with one option. |
| anything else | text | The value as text. Times are written the ISO way, such as `2025-01-31T09:30:00Z`. |
| anything else | `jsonb` without `selectOptions` | The value as JSON |
| `date` | `timestamp`, `timestamptz` | Midnight in UTC |
| `timestamp` | `timestamptz`, and back | The same time, in UTC |

If a value can't be converted, nothing is changed, and `migrate` says which value or how many:

```text
  x Change the type of age from VARCHAR(255) to INTEGER
      Invalid input syntax for type integer: "unknown". Either:
      - correct the values like that first
      - delete its values and start with an empty column: --drop patients.age
```

Every other change, such as `timestamptz` to `date`, is made only when the column has no values. Otherwise, keep the old field and add another one, or start over with an empty column as above.

A column that can already hold every value of the new type isn't changed. For example, a `text` column stays `text` when the field becomes a `varchar`: the API checks the length of new values. And a `VARCHAR(80)` that something else made fits a `varchar` field with `maxLength: 80`. The primary key keeps its type, because other tables may refer to it.

## References to other tables

When a field gets [`references`](entities.md#relations), its column becomes a foreign key. Say the clinic's appointments held the ids of doctors all along, and now the definition says so:

```text
appointments
  x Make doctor_id refer to doctors
      1 row has a doctor_id that no row of doctors has.
      Correct those rows first. To find them: SELECT value, count(*) FROM …

Nothing was changed on localhost:5432/clinic: 1 change can't be made yet.
```

Until then nothing checked the ids, so some can belong to doctors who are gone. Postgres accepts the foreign key only once every id is one that exists. The query in the message finds the others. If the column can be empty, `migrate` also prints the SQL that empties it in those rows. Correct them, and run it again:

```text
appointments
  ~ Make doctor_id refer to doctors

  ALTER TABLE "appointments" ADD FOREIGN KEY ("doctor_id") REFERENCES "doctors" ("id");

Apply this change to localhost:5432/clinic? (y/N)
```

In a new column or table there's nothing to correct, so the foreign key is made along with it.

## In a deployment

`adminx start` creates missing tables and indexes, but it doesn't change the columns of a table. Migrate before you start the new version:

```sh
npx adminx migrate --yes && npx adminx start
```

`--yes` applies the changes without asking. If one can't be made, nothing is changed, the command fails and the new version doesn't start.

| Exit code | Meaning |
| --- | --- |
| 0 | The tables match the definitions now. With `--dry-run` or `--out`: the SQL was written, or there's nothing to change. |
| 1 | Nothing was changed: a change can't be made yet, you said no, there was no terminal to ask on, or there was an error. |

- **Options can stay in the command** until every database is up to date. Once a column is renamed, filled in or deleted, the same option only adds a note. They do no harm on a new database either, so one command works for staging, production and CI.
- **Several servers can run it at once.** The first one makes the changes. The others wait, and find nothing left to do.
- **The old version of your app keeps running on the changed table** until the new one takes over. In between, it can't create rows without a value for a column that's now required, or save to one that was renamed or deleted.
- **Large tables take longer.** Changing a type or adding an index can take a while, and other queries on that table may have to wait. If the table is in use, `migrate` waits for up to 10 seconds, and then gives up without changing anything.
- **Make a backup first**, as before any migration. There's no command that undoes one.

## With another migration tool

If a tool such as Flyway changes your database, let AdminX write the SQL and leave running it to the tool. Set [`syncTables: false`](configuration.md#options), so AdminX creates nothing itself, and name the file as your tool expects:

```sh
npx adminx migrate --out sql/V2__add_email.sql
```

```sql
-- patients: add the column email (VARCHAR(255) UNIQUE)
ALTER TABLE "patients" ADD COLUMN "email" VARCHAR(255) UNIQUE;
```

It compares the definitions with the database that `DATABASE_URL` points at, and changes nothing there. The file has no `BEGIN` and `COMMIT`, because Flyway and most other tools run each file in a transaction. If the tables match already, no file is written.

## For AI agents

`adminx migrate` asks its question only in a terminal that a person can type in. An agent's commands have none, so it does this instead:

1. Run `npx adminx migrate --dry-run` and show the person what it would change.
2. Once they agree, run `npx adminx migrate --yes`, with the same `--rename`, `--fill` and `--drop` options.

The [builder](builder.md) tells an agent to do this when it changes an entity whose table may have to change.

## What it doesn't do

- **It keeps no history.** Each run compares the tables as they are with the definitions as they are, so there are no migration files to keep in order. To undo a change, undo it in the definition and migrate again. That doesn't bring back the values of a column you deleted.
- **It can't change what something else depends on**, such as the type of a column that a view uses. Postgres refuses that, `migrate` shows its message, and nothing is changed.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `Something else is using the table, and wasn't done after 10 seconds.` | A long query or an open transaction holds the table. Try again when it's done. |
| `Another migration of this database is running.` | Another `adminx migrate` has run for more than five minutes. Try again when it's done. |
| `Postgres refused this:` | The message below it says why, such as a view that uses the column. Nothing was changed. |
| `This needs a transaction, so the config's …` | `database` in your config is an object that only has `query()`. Give it a connection string or a node-postgres `Pool`, or run the SQL from `--dry-run` yourself. |
| It wants to add a column that's there under another name | Use `--rename`, or set the field's [`dbConfig.columnName`](entities.md#field-options) to the name in the table. |
