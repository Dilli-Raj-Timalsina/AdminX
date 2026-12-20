# AGENTS.md

Instructions for AI coding agents working in this repository. People are welcome to read it too; [CONTRIBUTING.md](CONTRIBUTING.md) is the human guide.

AdminX turns an entity definition into a Postgres table, a validated REST API, OpenAPI docs, MCP tools and a Next.js admin panel. Most requests in this repository are some form of "add a model" or "change a model": follow [Add an entity](#add-an-entity).

## Setup

```sh
pnpm install
cp backend/.env.example backend/.env   # once; the defaults match docker-compose.yml
pnpm db:up                             # Postgres 17 on localhost:5433 (needs Docker)
pnpm dev                               # API on :8080, admin panel on :3000
```

| Command | Use it to |
| --- | --- |
| `pnpm check` | Lint, typecheck, test and build everything, as CI does. Run it before you finish. |
| `pnpm --filter @adminx/backend test` | Run the backend tests (Vitest, no database needed) |
| `pnpm --filter @adminx/backend lint:fix` | Apply Biome's formatting and lint fixes to the backend |
| `pnpm --filter @adminx/frontend lint` | Lint the admin panel (ESLint) |
| `pnpm dev:backend` / `pnpm dev:frontend` | Run one app |
| `pnpm db:reset` | Delete the database's data and start fresh |

## Map

| Path | What's there |
| --- | --- |
| `entities/` | Entity definitions, one file each, shared by the API and the admin panel |
| `entities/index.ts` | Registers the entities in `entityList` |
| `entities/types.ts` | The definition format, `IEntity` |
| `backend/src/api/crud/helpers/` | Generators: table DDL, Zod schemas, routes, OpenAPI paths |
| `backend/src/api/crud/crud-service.ts` | The SQL for each operation |
| `backend/src/api/mcp/` | The MCP server at `/mcp` |
| `frontend/app/admin/` | Admin pages |
| `backend/README.md`, `frontend/README.md` | How each app works, file by file, and how to extend it |
| `docs/` | User documentation. [docs/architecture.md](docs/architecture.md) explains the whole flow. |

## Add an entity

An entity takes two edits, both in the `entities/` package that the API and the admin panel share. Then the backend creates the table at startup and serves the REST endpoints, the Swagger docs and the MCP tools for it, and the admin panel adds it to its sidebar.

1. **Define it.** Create `entities/<name>-entity.ts` exporting an `IEntity`, with `import type { IEntity } from "./types";`. Copy the shape of [`user-entity.ts`](entities/user-entity.ts).
2. **Register it.** Import it in `entities/index.ts` and add it to `entityList`.
3. **Restart the backend**, unless `pnpm dev` is running: it restarts on save. It logs `Database tables ready: …` with the new table.

### Rules for definitions

- **Names:** `key` and `dbConfig.tableName` are the plural, snake_case table name, such as `blog_posts`. Each `columnName` is snake_case too. Names use letters, digits and underscores, start with a letter or underscore, and have at most 63 characters. They appear in URLs (`/api/<table>`) and tool names (`<table>_list`), and the backend refuses to start if one is invalid. Avoid the column names `page`, `sort`, `search`, `limit`, `sum`, `avg`, `min` and `max`: the list and aggregate endpoints' parameters use them, so such a column can't be filtered in their query strings.
- **Primary key:** exactly one field has `key: "id"`. Make it `dbConfig: { columnName: "id", type: "uuid" }` with `inputOptions: { type: "text", label: "ID", readOnly: true }`. Postgres generates it.
- **Types:** pick `dbConfig.type`, then the matching `inputOptions.type`:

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
  | Reference to another record's id | `uuid` | `uuid` |

- **Required or optional:** every column is required on create unless it's `nullable: true`. Add `inputOptions.required: true` to text fields that mustn't be empty.
- **Rules:** `unique: true` for values that must not repeat, such as emails or slugs (duplicates get 409). `indexed: true` for columns that are often filtered. `saveOptions: { trim: true }` for user-typed text, and `saveOptions.validate: (value) => (bad ? { error: "message" } : undefined)` for anything else.
- **Timestamps:** set `dbConfig.timestamps: true` so each row gets `created_at` and `updated_at`, which the database fills in. Don't define fields with those column names as well.
- **Relations:** keep `relations: []`. Relations aren't implemented yet ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)); store a referenced id in a `uuid` column instead.
- **Changing an existing entity** doesn't alter its table, because tables are only created, never migrated ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)). In development, drop the table or run `pnpm db:reset`, then restart. Don't do that to data the user wants to keep without asking first.

[docs/entities.md](docs/entities.md) documents every option.

### Check your work

1. `pnpm check` passes.
2. With the backend running, `curl -s localhost:8080/api/<table>` returns `{"success":true,…}`.
3. A valid `POST /api/<table>` returns 201. An invalid one returns 400 with a message naming each bad field.
4. The entity appears in Swagger UI at http://localhost:8080/api-docs, and its tools appear in the MCP server's tool list.
5. http://localhost:3000/admin/<table>/list shows it, and its create form has an input for every field that isn't read-only.

## Conventions

- **SQL safety is not negotiable.** Request data never goes into SQL text. Table and column names come from entity definitions through `quoteIdent()`, values are bound as `$n` parameters, and route handlers read only `res.locals.validated`, never `req.body` or `req.query`.
- **Backend style:** TypeScript strict mode, formatted and linted by Biome (two spaces, 120 columns). Import from `@/…` instead of long relative paths.
- **Tests:** Vitest files go in `__tests__/` next to the code. Mock the `pg` pool as [`crud-service.test.ts`](backend/src/api/crud/__tests__/crud-service.test.ts) does. Add tests when you change SQL, schemas or MCP tools.
- **Frontend:** Next.js 16 with the App Router and React 19. Read [`frontend/AGENTS.md`](frontend/AGENTS.md) before you write Next.js code: APIs changed after most models' training data.
- **Docs:** update `docs/` when behavior changes, and add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) for anything users will notice.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) with the scopes `backend`, `frontend`, `docs` and `ci`, for example `feat(backend): add a products entity`.
- **Don't** commit `.env` files, edit `pnpm-lock.yaml` by hand, or remove the managed blocks in `frontend/AGENTS.md` (`next dev` writes them back).

## Use the running app

The backend's MCP endpoint exposes every entity as tools, which is handy for seeding and checking data while you work:

```sh
claude mcp add --transport http adminx http://localhost:8080/mcp
```

Call `describe_entities` to see the data model, then `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`. [docs/mcp.md](docs/mcp.md) has the details.
