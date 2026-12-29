# Architecture

AdminX is a library, [`adminxjs`](../packages/adminx/), that turns entity definitions into tables, validation schemas, routes, OpenAPI docs, an admin panel and MCP tools. This repository is a pnpm workspace with three parts, plus the project generator:

- **[`packages/adminx/`](../packages/adminx/)**: the `adminxjs` package: the `adminx()` middleware, the `adminx` CLI, and everything they generate from definitions
- **[`packages/admin-ui/`](../packages/admin-ui/)**: the admin panel, a Vite and React app. Its build is copied into `adminxjs` and served by it, so it isn't published on its own.
- **[`playground/`](../playground/)**: a project that uses `adminxjs` the way any project would, with sample entities, for developing AdminX
- **[`create-adminx/`](../create-adminx/)**: `npm create adminx`, which creates a new project that depends on `adminxjs`. It's published on its own and isn't part of the workspace.

```mermaid
flowchart LR
  config["adminx.config.ts<br/>entity definitions"] --> mw

  subgraph app["Your Express app, or adminx start"]
    mw["adminx(config)"]
    routes["REST API<br/>/api/&lt;table&gt;"]
    docs["OpenAPI, Swagger UI<br/>and llms.txt"]
    admin["Admin panel<br/>/admin"]
    mcp["MCP tools<br/>/mcp"]
    mw --> routes & docs & admin & mcp
  end

  routes --> db[(Postgres)]
  mcp --> db
  agent((AI agent)) -- MCP --> mcp
  browser((Browser)) --> admin
  admin -- fetch --> routes
  browser --> docs
```

## Startup

`adminx(config)` does the work that needs no database at once, and the rest on the first request:

1. **Resolve and check the definitions.** [`resolveConfig`](../packages/adminx/src/config.ts) passes `entities` to [`loadEntities`](../packages/adminx/src/load-entities.ts), which reads the JSON files among them. [`findEntityProblems`](../packages/adminx/src/entities/check.ts) then [checks](entities.md#checks) every definition, and [`resolveEntity`](../packages/adminx/src/entities/resolve.ts) fills in its defaults. Definitions with mistakes throw here, all of them in one error, before the app starts listening. `adminx check` runs the same step on its own.
2. **Build what doesn't change.** The database pool (or the pool you passed), the `CrudService`, the OpenAPI document and the routers are built once.
3. **Prepare the tables, on first use.** `ready()` reads the tables from Postgres's catalog and [compares](../packages/adminx/src/migrate/compare.ts) them with the definitions. It creates the tables and indexes that are missing, and logs what `adminx migrate` would change in the others. Requests to the API and the MCP endpoint wait for it. If Postgres can't be reached they get a 503, and the next request tries again. `adminx start` and `startServer()` call `ready()` before listening, so they fail at once instead.

`close()` ends open MCP streams and the pool AdminX opened. A pool you passed in stays open.

## The CLI

[`packages/adminx/src/cli/`](../packages/adminx/src/cli/) is the `adminx` command. It loads `.env` with Node's `process.loadEnvFile`, then `adminx.config.ts` with [jiti](https://github.com/unjs/jiti), so TypeScript config and entity files need no build step. `start` runs [`startServer`](../packages/adminx/src/server.ts), which wraps the middleware in an Express app with Helmet, a rate limit and optional CORS. `dev` runs `start` in a child process and restarts it when a file changes. `migrate` makes the same comparison as the startup, asks the database whether the rows allow each change, and applies all of them in one transaction once the person agrees ([Migrations](migrations.md)). `pull` goes the other way: it reads tables that the project has no definition for, and writes one for each ([Use a database you already have](existing-database.md)). The `generate` commands call the same generators as the middleware, without a database. `mcp` serves the [builder](builder.md) from [`src/builder/`](../packages/adminx/src/builder/): an MCP server on standard input and output that previews definitions with those generators, and writes them as JSON files once the person approves.

## Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant R as adminx() router
  participant V as validateRequest
  participant S as CrudService
  participant P as Postgres
  C->>R: PATCH /api/users/:id
  R->>R: wait for the tables, parse the JSON body
  R->>V: router for the users entity
  V->>V: parse params, query and body with Zod
  alt invalid input
    V-->>C: 400 listing every problem
  else valid input
    V->>S: update(entity, id, parsed body)
    S->>P: UPDATE "users" SET "is_active" = $1 WHERE "id" = $2 RETURNING *
    P-->>S: updated row, no row, or an error
    S-->>C: 200, 404, 400 or 409 in the standard envelope
  end
```

- **The router** ([`adminx.ts`](../packages/adminx/src/adminx.ts)): mounts the MCP endpoint first, because it reads request bodies itself, then the API with its own JSON body parser, the health check, the docs, llms.txt and the admin panel. Each is skipped when it's turned off. Requests that match none of them go on to the app's next handler.
- **Routes** ([`crud-routes.ts`](../packages/adminx/src/http/crud-routes.ts)): one Express router per entity, mounted at `<api path>/<tableName>`.
- **Validation** ([`http-handler.ts`](../packages/adminx/src/http/http-handler.ts)): `validateRequest` parses each part of the request with the entity's Zod schemas and stores the result in `res.locals.validated`. Handlers read only from there, never from `req.body` or `req.query`. It parses the query string itself ([`query.ts`](../packages/adminx/src/http/query.ts)), so filters such as `price[gte]=10` read the same whatever query parser the host app uses.
- **Service** ([`crud-service.ts`](../packages/adminx/src/core/crud-service.ts)): builds the SQL, runs it on the database it was given and returns a `ServiceResponse`. When a request asks to `include` [related records](api.md#related-records), it reads them with one more query for each table. Postgres errors become HTTP statuses: unique and foreign key violations are 409, invalid values 400, and anything else 500.
- **Errors** ([`error-handler.ts`](../packages/adminx/src/http/error-handler.ts)): unknown paths under the API get a JSON 404, and errors in AdminX's routes become JSON responses that hide details for 5xx statuses.

## MCP endpoint

[`packages/adminx/src/mcp/`](../packages/adminx/src/mcp/) serves the [MCP server](mcp.md). It builds six tools per entity from the same generators as the routes, and each tool calls `CrudService`:

- Tool arguments are parsed by the entity's Zod schemas, so they follow the same rules as request bodies, except that unknown fields are rejected instead of dropped.
- Tool input schemas are converted to JSON Schema with zod-to-openapi, like the OpenAPI document.
- Host and Origin validation run before the SDK's handler, which serves each request with a fresh server and keeps no sessions.

## Admin panel

The admin panel ([`packages/admin-ui/`](../packages/admin-ui/)) is a single-page React app. `pnpm build` builds it with Vite, and [`copy-assets.mjs`](../packages/adminx/scripts/copy-assets.mjs) copies the result into `adminxjs`'s `dist/admin/`.

[`admin-ui.ts`](../packages/adminx/src/http/admin-ui.ts) serves it. Every page path gets `index.html` with a `<base href>` for the path it's mounted at, so deep links and any mount prefix work. The app then loads `config.json` from the same place: the title, the absolute path of each part, and the resolved entities as JSON. Functions in definitions, such as `saveOptions.validate`, don't survive JSON, so they run only on the server, which reports their errors per field.

The pages call the REST API with `fetch`:

- `/` shows each entity with its record count.
- `<table>/list` renders a data table that loads one page at a time, sorted and searched by the API, with editing and deleting, and CSV export and import. Where a record refers to another, it shows the other one's name.
- `<table>/create`, and the edit dialog on the list page, render a form from the entity's fields, with an input for each `inputOptions.type`. A field that refers to another entity gets a list of its records, which the API pages and searches. An edit sends only the fields that changed. When the API names inputs in `responseObject.errors`, the form shows each message on its input.
- `entities` shows the definitions, `designer` drafts a new one as code, and `connect` shows how to connect MCP clients.

## Keeping SQL safe

Request data never becomes part of the SQL text:

- Table and column names come only from entity definitions. They pass through `quoteIdent()`, which accepts plain identifiers only and quotes them, and they're checked when AdminX starts.
- Values are always bound parameters (`$1`, `$2`, and so on).
- Before building a query, the service drops any key that isn't one of the entity's columns, even though validation has already removed them.

## Code map

The [library guide](../packages/adminx/GUIDE.md) and the [admin panel guide](../packages/admin-ui/README.md) go through each part file by file.

| Path in `packages/adminx/src/` | Responsibility |
| --- | --- |
| `index.ts`, `entities/index.ts` | The public API: `adminxjs` and the browser-safe `adminxjs/entities` |
| `adminx.ts` | The `adminx()` middleware: builds and mounts every part |
| `config.ts` | `defineConfig`, the options and their defaults |
| `server.ts` | `startServer()`: the standalone Express app the CLI runs |
| `cli/` | The `adminx` command |
| `entities/` | The `IEntity` type, `defineEntity` and its defaults, and the rules every part shares, such as which columns a list can sort, search and filter, and which entities refer to each other |
| `core/database.ts` | The database: a connection string, pool options or your own pool |
| `core/table-definition.ts`, `core/sync-tables.ts` | DDL for tables, foreign keys and indexes, and creating the missing tables and indexes at startup |
| `migrate/` | What it takes to change the tables to match the definitions, for the startup and `adminx migrate` |
| `core/crud-schema.ts`, `core/aggregate-schema.ts`, `core/crud-model.ts` | Zod schemas for create, update, list and aggregate queries and rows |
| `core/crud-service.ts` | SQL for each operation |
| `http/` | Express routes, request validation, request logging, errors, the health check and the admin panel's files |
| `openapi/` | The OpenAPI document, Swagger UI, llms.txt and the Markdown reference |
| `mcp/` | The MCP server: tools, schema adapter and the endpoint |
| `core/csv.ts`, `core/export-csv.ts`, `core/import-csv.ts` | Reading and writing CSV, and what each cell becomes |
| `pull/` | Definitions from the tables of a database, for `adminx pull` |
| `builder/` | The MCP server behind `adminx mcp`, which adds and changes entities |

## Known limitations

These are tracked on the [roadmap](../ROADMAP.md):

- A many-to-many relation needs an entity for the links ([Kinds of relations](entities.md#kinds-of-relations)). A field can't hold a list of records yet.
- There's no authentication ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)): put your own in front of AdminX.
