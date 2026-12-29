# AGENTS.md

Instructions for AI coding agents working in this repository. People are welcome to read it too; [CONTRIBUTING.md](CONTRIBUTING.md) is the human guide.

AdminX turns an entity definition into a Postgres table, a validated REST API, OpenAPI docs, MCP tools and an admin panel. It's published to npm as [`adminxjs`](packages/adminx/): projects install it and mount `adminx(config)` in Express or run `adminx dev`. Most requests in this repository are some form of "add a model" or "change a model": follow [Add an entity](#add-an-entity).

## Setup

```sh
pnpm install
cp playground/.env.example playground/.env   # once; the defaults match docker-compose.yml
pnpm db:up                                   # Postgres 17 on localhost:5433 (needs Docker)
pnpm dev                                     # the playground's API on :8080, the admin panel with hot reload on :3000
```

| Command | Use it to |
| --- | --- |
| `pnpm check` | Lint, typecheck, test and build everything, as CI does. Run it before you finish. |
| `pnpm --filter adminxjs test` | Run the library's tests (Vitest, no database needed) |
| `pnpm --filter @adminx/admin-ui test` | Run the admin panel's unit and component tests (Vitest, Testing Library, jsdom; no database needed) |
| `pnpm test:integration` | Run the integration tests against Postgres (`pnpm db:up` first, `DATABASE_URL` if not on :5433). Not part of `pnpm check`; CI runs them. |
| `pnpm test:e2e` | Run the browser tests of the admin panel in `e2e/` (Playwright; `pnpm db:up` and `pnpm build` first, `DATABASE_URL` if not on :5433). Not part of `pnpm check`; CI runs them. |
| `pnpm --filter @adminx/e2e screenshots` | Take the README's pictures of the admin panel again, after changing how it looks (`pnpm db:up` and `pnpm build` first, `DATABASE_URL` if not on :5433) |
| `pnpm --filter adminxjs lint:fix` | Apply Biome's formatting and lint fixes to the library |
| `pnpm --filter @adminx/admin-ui lint:fix` | The same for the admin panel |
| `pnpm dev:api` / `pnpm dev:admin` | Run the playground's API, or the admin panel's dev server, alone |
| `pnpm --filter @adminx/playground check-entities` | Validate the playground's entities without a database (`adminx check`) |
| `pnpm pack:adminx` | Build the npm tarball into `dist/`, then `node scripts/smoke-test.mjs dist/adminxjs-*.tgz` installs and tests it like a user would (needs `DATABASE_URL`) |
| `pnpm db:migrate` | Change the playground's tables to match its entities, after you confirm (`adminx migrate`). `--dry-run` only prints the SQL. |
| `pnpm db:reset` | Delete the database's data and start fresh |

## Map

| Path | What's there |
| --- | --- |
| `e2e/` | Playwright tests that drive the admin panel against the built playground, and `readme/`, which takes the README's pictures |
| `playground/entities/` | The sample entity definitions, one file each, in TypeScript or JSON |
| `playground/adminx.config.ts` | Registers them in `entities`, and sets the titles |
| `packages/adminx/src/entities/` | The definition format (`types.ts`, and `schema.ts` for JSON), its checks (`shape.ts`, `check.ts`), its rules (`rules.ts`), what entities refer to (`references.ts`), and `defineEntity` and its defaults (`define.ts`, `resolve.ts`) |
| `packages/adminx/entity.schema.json` | The format's JSON Schema. Generated: `pnpm --filter adminxjs test -u` updates it |
| `packages/adminx/src/core/` | Table DDL, Zod schemas, and the SQL for each operation (`crud-service.ts`) |
| `packages/adminx/src/http/`, `src/openapi/`, `src/mcp/` | Express routes, the OpenAPI docs and llms.txt, and the MCP server |
| `packages/adminx/src/adminx.ts`, `src/cli/` | The `adminx()` middleware and the `adminx` CLI |
| `packages/adminx/src/migrate/` | Compares the tables in the database with the definitions, at startup and for `adminx migrate` ([docs/migrations.md](docs/migrations.md)) |
| `packages/adminx/src/pull/` | `adminx pull`, which writes definitions from the tables of a database ([docs/existing-database.md](docs/existing-database.md)) |
| `packages/adminx/src/builder/` | `adminx mcp`, the MCP server that lets agents add and change entities ([docs/builder.md](docs/builder.md)) |
| `packages/admin-ui/src/` | The admin panel: a Vite and React app, built into the package |
| `packages/adminx/GUIDE.md`, `packages/admin-ui/README.md` | How each package works, file by file, and how to extend it |
| `create-adminx/` | `npm create adminx`. `project/` is the project it creates, with the same config and entity as `adminx init` |
| `docs/` | User documentation. [docs/architecture.md](docs/architecture.md) explains the whole flow. |

## Add an entity

An entity is one JSON file. AdminX creates the table at startup and serves the REST endpoints, the Swagger docs and the MCP tools for it, and the admin panel adds it to its sidebar.

In this repository, the entities live in the playground. In a project that uses `adminxjs`, find its `adminx.config.ts` (or the `adminx({ entities })` call) and put the file next to the entities it already has.

1. **Define it.** Create `playground/entities/<table>.json`:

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
       {
         "key": "status",
         "dbConfig": { "type": "varchar", "indexed": true },
         "inputOptions": {
           "selectOptions": [
             { "label": "To do", "value": "todo" },
             { "label": "Done", "value": "done" }
           ]
         }
       },
       { "key": "priority", "dbConfig": { "type": "smallint" }, "saveOptions": { "min": 1, "max": 5 } },
       { "key": "dueOn", "dbConfig": { "type": "date", "nullable": true } }
     ]
   }
   ```

   AdminX adds the `id` primary key, the table name (the key in snake_case), the column names (`dueOn` → `due_on`), the labels and the input types. Set any of them yourself only when the default is wrong.
2. **Register it**, if the config doesn't list the folder yet: `entities: ["./entities"]` serves every JSON file in it. The playground's does.
3. **Check it.** `pnpm --filter @adminx/playground check-entities` (`npx adminx check` in a project) lists every mistake, with its place and what to write instead. Fix them all, and run it again.
4. **Restart AdminX**, unless `pnpm dev` is running: it restarts on save. It logs `Database tables ready: …` with the new table.

**Use TypeScript instead** when a field needs a function (`saveOptions.validate` or `transform`), or when the project keeps its definitions in code. It's the same object: export `defineEntity({ key: "tasks", … })` from `playground/entities/<name>-entity.ts`, import it in `playground/adminx.config.ts`, and add it to `entities`.

### Rules for definitions

- **Names:** `key` is the plural table name, such as `blog_posts` or `blogPosts`; the table name is its snake_case form. Field keys may be camelCase; their column names are snake_case. Names use letters, digits and underscores, start with a letter or underscore, and have at most 63 characters. They appear in URLs (`/api/<table>`) and tool names (`<table>_list`), and AdminX refuses to start if one is invalid. Avoid the column names `page`, `sort`, `search`, `include`, `limit`, `sum`, `avg`, `min`, `max` and `timeZone`: the list and aggregate endpoints' parameters use them, so such a column can't be filtered in their query strings.
- **Primary key:** leave it out: AdminX adds an `id` uuid that Postgres generates. Define a field with `key: "id"` only for another type, such as `{ key: "id", dbConfig: { type: "integer" } }`.
- **Types:** pick `dbConfig.type`. AdminX picks the matching `inputOptions.type`, so set it only to choose another input:

  | Data | `dbConfig.type` | `inputOptions.type` |
  | --- | --- | --- |
  | Short text, names, emails | `varchar` (255 characters at most) | `text` |
  | Long text | `text` | `textarea` |
  | One of a fixed set of values | `varchar` | `select`, with `selectOptions: [{ label, value }]` |
  | Any number of a fixed set of values | `jsonb` | `multi-select`, with `selectOptions` |
  | Yes or no | `boolean` | `checkbox` |
  | Whole number | `integer` (or `smallint`) | `number` |
  | Decimal number, money | `float` | `number` |
  | Date, date and time | `date`, `timestamptz` | `date` |
  | Arbitrary JSON | `jsonb` | `json` |
  | The id of another entity's record | `uuid`, with `references` | `select`, which lists the records by name |

- **Required or optional:** every column is required on create unless it's `nullable: true` or has a `default`, such as `"default": "todo"` in `dbConfig` for a status, or `false` for a yes or no. Prefer a default to `nullable` when an empty value would mean nothing. Add `inputOptions.required: true` to text fields that mustn't be empty.
- **Column options:** `unique: true` for values that must not repeat, such as emails or slugs (duplicates get 409). `indexed: true` for columns that are often filtered.
- **Rules**, in `saveOptions`: `trim: true` for user-typed text, `min` and `max` for numbers, and for text `minLength`, `maxLength`, `format: "email"` or `"url"`, and `pattern` with a `patternMessage`. Only for anything else, and only in TypeScript, `validate: (value) => (bad ? { error: "message" } : undefined)`.
- **Timestamps:** set `dbConfig.timestamps: true` so each row gets `created_at` and `updated_at`, which the database fills in. Don't define fields with those column names as well.
- **Relations:** a field that holds the id of another entity's record names that entity's key in `references`: `{ "key": "doctorId", "dbConfig": { "type": "uuid", "references": "doctors" } }`. The column becomes a foreign key, forms list the doctors by name, and `?include=doctor` returns the record. `onDelete` says what happens to this record when that one is deleted: `"restrict"`, the default, refuses to delete it; `"cascade"` deletes this one too, for records that belong to it; `"set-null"` empties the column, which has to be `nullable`. Define it on one side only. `unique: true` makes it one-to-one. For many-to-many, add an entity for the links, with two such fields and a unique index on both in `dbConfig.indexes`.
- **Changing an existing entity** doesn't change its table until you migrate it. Run `pnpm db:migrate --dry-run` (in another project, `npx adminx migrate --dry-run`) and show the user what it would change. Once they agree, run it with `--yes` instead of `--dry-run`. When a change needs a decision, the output says which option to add: `--rename` for a field with a new name, `--fill` for what existing rows get in a required column. Never use `--drop`, drop a table or run `pnpm db:reset` without asking first: that deletes data. [docs/migrations.md](docs/migrations.md) has the details.

[docs/entities.md](docs/entities.md) documents every option.

### Check your work

1. `pnpm check` passes.
2. With AdminX running, `curl -s localhost:8080/api/<table>` returns `{"success":true,…}`.
3. A valid `POST /api/<table>` returns 201. An invalid one returns 400 with a message naming each bad field.
4. The entity appears in Swagger UI at http://localhost:8080/api-docs, and its tools appear in the MCP server's tool list.
5. http://localhost:8080/admin/<table>/list shows it (or :3000 with `pnpm dev`), and its create form has an input for every field that isn't read-only.

## Conventions

- **SQL safety is not negotiable.** Request data never goes into SQL text. Table and column names come from entity definitions through `quoteIdent()`, values are bound as `$n` parameters, and route handlers read only `res.locals.validated`, never `req.body` or `req.query`.
- **Style:** TypeScript strict mode, formatted and linted by Biome (two spaces, 120 columns) in every package. Import from `@/…` instead of long relative paths.
- **Tests:** Vitest files go in `__tests__/` next to the code. Pass a fake database as [`crud-service.test.ts`](packages/adminx/src/core/__tests__/crud-service.test.ts) does, or use `createTestApp` from [`helpers.ts`](packages/adminx/src/__tests__/helpers.ts) for HTTP tests. Add tests when you change SQL, schemas or MCP tools. For behavior only Postgres can confirm (constraints, DDL, real queries), add a `*.integration.test.ts` under `__tests__/integration/` using `startIntegrationApp`.
- **The library is a library:** code in `packages/adminx/src` runs inside other people's apps. Read environment variables only as defaults, in `config.ts`, `core/database.ts`, `server.ts` and `cli/`. Don't change global state (such as `pg`'s type parsers), call `process.exit` outside `cli/`, or depend on the host app's middleware. Anything exported from `src/index.ts` is public API: changing it is a breaking change.
- **Admin panel:** Vite, React 19 and wouter. Entity definitions reach it as JSON from `config.json`, so it never sees functions such as `saveOptions.validate`.
- **Docs:** update `docs/` when behavior changes, name new tools, commands and options in `README.md` too (a test checks), and add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) for anything users will notice.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) with the scopes `adminx`, `admin-ui`, `playground`, `create-adminx`, `docs` and `ci`, for example `feat(adminx): add a uuid filter`.
- **Don't** commit `.env` files or edit `pnpm-lock.yaml` by hand.

## Use the running app

The MCP endpoint exposes every entity as tools, which is handy for seeding and checking data while you work:

```sh
claude mcp add --transport http adminx http://localhost:8080/mcp
```

Call `describe_entities` to see the data model, then `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`. [docs/mcp.md](docs/mcp.md) has the details.
