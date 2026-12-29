# adminxjs: how the library works

`adminxjs` is an Express middleware and a CLI. It reads entity definitions and, for each one, creates a Postgres table, serves validated REST routes and an aggregate endpoint, publishes an OpenAPI document with Swagger UI and an llms.txt summary, serves the admin panel, and exposes tools for AI agents over MCP. There's no per-entity code here. Everything is generated from the definitions when `adminx()` is called.

This guide explains how the library works and how to change it. To call the generated API, read the [API guide](../../docs/api.md). For the definition format, read the [entity reference](../../docs/entities.md). The admin panel is a separate package, [`packages/admin-ui`](../admin-ui/), with [its own guide](../admin-ui/README.md).

- [Run it](#run-it)
- [Source layout](#source-layout)
- [The handler](#the-handler)
- [Startup](#startup)
- [Middleware and routes](#middleware-and-routes)
- [From a definition to an endpoint](#from-a-definition-to-an-endpoint)
- [Validation schemas](#validation-schemas)
- [The CRUD service](#the-crud-service)
- [Responses and errors](#responses-and-errors)
- [API docs](#api-docs)
- [MCP server](#mcp-server)
- [The admin panel](#the-admin-panel)
- [The CLI](#the-cli)
- [Configuration](#configuration)
- [Logging](#logging)
- [Testing](#testing)
- [Build and publish](#build-and-publish)
- [Running in production](#running-in-production)
- [Extending the library](#extending-the-library)
- [Conventions](#conventions)
- [Troubleshooting](#troubleshooting)

## Run it

To work on AdminX you need Node.js 22.22.1 or later, or 24.11 or later (24 is pinned in [`.nvmrc`](../../.nvmrc)), pnpm and Postgres 13 or later. The repository's [Docker Compose file](../../docker-compose.yml) runs Postgres 17 for you. From the repository root:

```sh
pnpm install
cp playground/.env.example playground/.env   # once; DATABASE_URL matches docker-compose.yml
pnpm db:up                                   # Postgres 17 on localhost:5433
pnpm dev                                     # the API on :8080, the admin panel on :3000
```

[`playground/`](../../playground/) is a sample app that uses the package the way a project would: an [`adminx.config.ts`](../../playground/adminx.config.ts) and five entities in [`entities/`](../../playground/entities/): four in TypeScript, and one in a JSON file, `reviews.json`. `pnpm dev` runs `adminx dev` there from this package's source, with tsx, so nothing needs building. It also starts the admin panel's Vite dev server, at http://localhost:3000/admin.

When the server is ready, it logs `[adminx] Database tables ready: …` and prints the addresses of the admin panel, the API, its docs, the MCP endpoint, `/llms.txt` and the health check. Try it:

```sh
curl -s localhost:8080/health-check
curl -s 'localhost:8080/api/users?pageSize=2&sort=name'
```

`adminx dev` restarts the server when a file in `playground/` or in this package's `src/` changes. The API on port 8080 also serves the built admin panel at `/admin`, once you've run `pnpm build`.

Run these from the repository root:

| Command | Does |
| --- | --- |
| `pnpm dev` | Run the playground with `adminx dev`, and the admin panel's dev server |
| `pnpm dev:api` / `pnpm dev:admin` | Run one of them |
| `pnpm start` | Run the playground with the built package (`adminx start`). Run `pnpm build` first. |
| `pnpm check` | Lint, type-check, test and build every package, as CI does |
| `pnpm pack:adminx` | Pack the package into `dist/adminxjs-<version>.tgz` at the repository root |
| `pnpm db:up` / `pnpm db:down` / `pnpm db:reset` | Start the database, stop it, or delete its data and start fresh |

Run these from `packages/adminx/`, or from the root with `pnpm --filter adminxjs <script>`:

| Command | Does |
| --- | --- |
| `pnpm build` | Bundle `src/` into `dist/` with tsup, then copy in Swagger UI and the admin panel ([Build and publish](#build-and-publish)) |
| `pnpm test` / `pnpm test:watch` | Run the Vitest suite once, or again on every change |
| `pnpm lint` / `pnpm lint:fix` | Check, or fix, formatting and lint with Biome |
| `pnpm format` | Format with Biome |
| `pnpm typecheck` | Type-check with TypeScript |
| `pnpm clean` | Delete `dist/` and `coverage/` |

## Source layout

```text
src/
  index.ts               the public API: what `import … from "adminxjs"` gets
  adminx.ts              adminx() and createHandler: the middleware, table sync and mounting order
  config.ts              AdminxConfig, defineConfig and resolveConfig
  load-entities.ts       findDefinitions reads the JSON files in `entities`; loadEntities also checks and resolves them
  server.ts              createApp and startServer: the standalone server the CLI runs
  logger.ts              the Logger interface, consoleLogger and silentLogger
  assets.ts              finds Swagger UI's files and the admin panel's build
  version.ts             VERSION, set at build time
  builder/               adminx mcp: the MCP server that lets agents add and change entities
    server.ts            createBuilderServer: its four tools, and the question to the person
    project.ts           readProject: the project's definitions as they are, valid or not
    preview.ts           what definitions would change, in SQL and in words, and writing them
    json.ts              formatJson, and the path to the installed JSON Schema
  cli/
    index.ts             the adminx binary: arguments, start, generate and check
    init.ts              adminx init
    dev.ts               adminx dev: runs start in a child process, and restarts it on changes
    migrate.ts           adminx migrate: shows the changes, asks, and applies them or writes their SQL
    pull.ts              adminx pull: writes the definitions, and a config if there's none
    mcp.ts               adminx mcp: serves the builder on standard input and output
    load.ts              loads .env and adminx.config.ts, and makes the paths in `entities` absolute
    output.ts            colors, CliError and runCommand
  core/
    database.ts          createDatabase: a pool from a connection string or options, or the app's own
    crud-service.ts      CrudService: the SQL for each operation
    crud-schema.ts       Zod schemas for bodies, list queries, filters, rows and MCP input
    aggregate-schema.ts  Zod schemas for the aggregate query and MCP input
    crud-model.ts        groups an entity's schemas, and validates the :id param
    table-definition.ts  the SQL of tables, foreign keys and indexes, and generateSql
    sync-tables.ts       creates missing tables and indexes at startup, and logs what else differs
    csv.ts               parseCsv and csvLine, and what keeps text from running as a formula in a spreadsheet
    export-csv.ts        toCsv: rows as a CSV file, piece by piece
    import-csv.ts        readRecords: the records in a CSV file, or everything there is to correct
    sql.ts               quoteIdent, quoteExisting and escapeLike
    literal.ts           literal: a value as SQL text, for DDL, which takes no parameters
    service-response.ts  the response envelope and the field error types
  migrate/               what it takes to make the tables match the definitions
    live-tables.ts       readLiveTables: the tables as they are in the database
    compare.ts           compareTables: the changes, their SQL, and what the rows have to allow
    defaults.ts          reads the defaults that Postgres reports, and compares them with the definition's
    column-types.ts      how the values of one column type become another
    requests.ts          readRequests: the options --rename, --fill and --drop
    migration.ts         planMigration checks the rows, and applyMigration makes the changes
    statement.ts         a statement and its values, and toSql, which writes them as one text
  pull/                  definitions from the tables of a database, for adminx pull
    read-tables.ts       readFoundTables: every table of the schema, with its enums, defaults and comments
    column-type.ts       fieldTypeOf: the field that suits a column's type
    definitions.ts       toDefinitions: tables to definitions, and what's left out or skipped
    pull-tables.ts       pullTables: which tables to read, and checks of what comes out
  entities/              published as adminxjs/entities, which the admin panel imports too
    index.ts             what adminxjs/entities exports
    types.ts             IEntity, EntityDefinition and the other definition types
    define.ts            defineEntity and resolveEntities: check definitions, then resolve them
    resolve.ts           resolveEntity: defaults and timestamps, and COLUMN_INPUT_TYPES
    schema.ts            the definition format as a Zod schema, and as the JSON Schema in entity.schema.json
    shape.ts             checkShape: missing, unknown and misplaced properties, and what to write instead
    check.ts             findEntityProblems and EntityDefinitionError: every check run at startup
    defaults.ts          defaultProblem: why a new record can't have a field's default
    rules.ts             the rules in saveOptions, such as min and pattern: brokenRules and describeRules
    references.ts        what entities refer to, what records are called, and what deleting one does
    columns.ts           what each column type holds, and isSearchable, isSortable and filterOperators
    utils.ts             primary key and column helpers
  http/
    crud-routes.ts       the Express router for one entity
    csv.ts               sendCsv, and readCsvBody for an import's file
    query.ts             parseQuery: reads the query string, brackets included
    http-handler.ts      validateRequest, handleServiceResponse and asyncHandler
    error-handler.ts     the JSON 404 and the JSON error handler
    health.ts            the health check, and its OpenAPI path
    admin-ui.ts          serves the admin panel and its config.json
    per-mount.ts         perMountPath: builds and caches what depends on the mount path
    security-headers.ts  the Content Security Policies and other security headers of the admin panel and the docs
  openapi/
    document.ts          generateOpenApiDocument
    paths.ts             the OpenAPI paths for one entity
    responses.ts         wraps a schema in the response envelope, for the docs
    docs-ui.ts           Swagger UI and openapi.json
    llms-txt.ts          builds and serves /llms.txt
    markdown.ts          tableCell: escapes text for a markdown table
    reference.ts         generateReference: a Markdown reference, for adminx generate docs
  mcp/
    handler.ts           the /mcp route: host and origin checks, then the MCP handler
    server.ts            describe_entities, describeEntity, the six tools for each entity, and the resources
    tool-schema.ts       turns a Zod schema into an MCP tool schema
    tool-result.ts       a tool's result, or its error, as MCP content
```

Tests live in `__tests__/` folders next to the code they cover, and the shared helpers and fixtures in `src/__tests__/`. Around `src/` are the Biome, TypeScript, Vitest and tsup configs (`biome.json`, `tsconfig.json`, `vite.config.mts`, `tsup.config.ts`) and the build scripts in `scripts/`.

## The handler

[`adminx(config)`](src/adminx.ts) resolves the config and calls `createHandler`, which builds an Express `Router` and returns it with a few members added. The result is an `AdminxHandler`:

| Member | What it is |
| --- | --- |
| the function itself | `(req, res, next)` middleware. Mount it with `app.use()`, at the root or under a path, in Express 4 or 5. Requests it doesn't serve go on to `next()`. |
| `ready()` | Creates missing tables and indexes, once ([Startup](#startup)) |
| `close()` | Ends open MCP streams, then closes the database pool if AdminX opened it |
| `entities` | The served entities, with defaults filled in |
| `openapi` | The OpenAPI document |
| `paths` | Where each part is served, relative to where the handler is mounted, or `null` when it's off |

Nothing is module-level. Each handler has its own database, `CrudService`, OpenAPI document and MCP tools, so one process can mount several handlers with different entities or databases, and each test can create its own.

### The database

The `database` option is a connection string, node-postgres pool options, or a `Queryable`: anything with node-postgres's `query` method, such as a pool the app already has. [`createDatabase`](src/core/database.ts) turns it into a `Database`, with `query(text, values)`, `close()`, `transaction(work)` for migrations, and a `description` for messages, such as `localhost:5433/adminx`, without the password.

- **A connection string or options:** AdminX creates a `pg.Pool`. It connects on the first query, logs a warning instead of crashing when an idle connection drops, and `close()` ends it.
- **A `Queryable`:** AdminX only ever calls `query({ text, values, types })` on it, and `close()` leaves it open. The app owns it. The tests pass a fake one. Only a node-postgres pool can give AdminX a connection for a transaction, so `transaction` is undefined for anything else.
- **Nothing:** `DATABASE_URL`, or node-postgres's own `PGHOST`, `PGDATABASE` and other `PG*` variables. When none of them is set, `adminx()` throws `AdminX needs a Postgres database…`.

Every query passes `types: queryTypes`, which returns a `DATE` as its `YYYY-MM-DD` text and a `TIMESTAMP` as ISO 8601 text without an offset, rather than a `Date` in the server's time zone, a `TIMESTAMPTZ` as ISO 8601 text in UTC with the microseconds that a `Date` would lose, and a `BIGINT` or `NUMERIC` as a number, unless it has more digits than a number keeps. It's set on each query, so the app's own queries and node-postgres's global parsers are left alone.

### Mount paths

Every path AdminX serves is relative to where the handler is mounted: `app.use("/backoffice", adminx(config))` serves `/backoffice/api/users`, `/backoffice/admin` and so on. The parts that print links work out the mount path from `req.baseUrl` on each request:

- The OpenAPI document's `servers` URL is the mount path ([`docs-ui.ts`](src/openapi/docs-ui.ts)).
- The admin panel's `config.json` gives absolute paths, and its `index.html` gets a matching `<base href>` ([`admin-ui.ts`](src/http/admin-ui.ts)).
- `/llms.txt` ([`llms-txt.ts`](src/openapi/llms-txt.ts)) and the result of `describe_entities` ([`server.ts`](src/mcp/server.ts)) are built once for each mount path, the first time they're asked for there, with `perMountPath` ([`per-mount.ts`](src/http/per-mount.ts)). A mount path with parameters, such as `/:tenant`, has many, so the cache is cleared when it holds 100.

`resolveConfig` strips trailing slashes from the paths. It refuses a path that is `/`, that doesn't start with `/`, or that contains `?`, `#`, `*` or `:`, and two parts at the same path.

## Startup

`adminx(config)` does this before it returns, without querying the database:

1. **Read the definitions.** [`resolveConfig`](src/config.ts) needs an `entities` array, and passes it to [`loadEntities`](src/load-entities.ts). A string in it is the path of a JSON file, or of a folder whose JSON files each hold one entity. The CLI has already made paths absolute from the config file's folder; the rest are relative to the working directory.
2. **Check them.** [`findEntityProblems`](src/entities/check.ts) takes the definitions as they were written, of any shape, and returns every problem with its place and what to do about it. `loadEntities` throws them as one `EntityDefinitionError`.
   - [`checkShape`](src/entities/shape.ts) compares a definition with the format in [`schema.ts`](src/entities/schema.ts). It reports what's missing, unknown or of the wrong type, and makes a corrected copy, with misnamed and misplaced properties where they belong.
   - The other checks run on that copy, so one pass finds every mistake: names, repeated tables and columns, references to entities that aren't there or have another type of id, inputs, options and rules that don't suit the column, and indexes on fields that don't exist. [Checks](../../docs/entities.md#checks) lists them for users.

   `defineEntity` runs the same checks on its own definition, with `partial: true`, since it can't know the entities that it refers to. The admin panel's designer runs them on a draft, together with the entities that are there.
3. **Resolve them.** [`resolveEntity`](src/entities/resolve.ts) fills in what's left out: table and column names in snake_case, labels, input types, and an `id` uuid primary key when no field has the key `id`. It also turns `dbConfig.timestamps: true` into `created_at` and `updated_at` fields, so nothing else handles that option. Entities from `defineEntity` are already resolved, and resolving them again changes nothing.
4. **Resolve the options.** `resolveConfig` fills in every default, checks the paths ([Mount paths](#mount-paths)), and reads `api.bodyLimit` into bytes with `parseByteSize`.
5. **Build the handler.** `createHandler` creates the database, the `CrudService`, the OpenAPI document and the MCP tool schemas, once, and mounts the routers.

The tables come later. `ready()` runs [`syncEntityTables`](src/core/sync-tables.ts), which [compares the tables](#migrations) with the definitions and creates the tables and indexes that are missing, each table after the ones it refers to. It doesn't touch the columns of a table that exists. When something else differs, it logs what `adminx migrate` would change. When it's done, it logs `Database tables ready: …`.

- Requests to the API and the MCP endpoint wait for `ready()`. The first one starts it, and the others wait for the same promise.
- If it fails, the waiting requests get a 503 and the error is logged. The next request tries again.
- An app can `await handler.ready()` at startup to find out right away when the database can't be reached. It rejects with `Could not prepare the database tables on <where>: <reason>`.
- `syncTables: false` skips it, for apps that manage the schema themselves.

On shutdown, `close()` ends open MCP streams, then closes the pool if AdminX created it. [`startServer`](src/server.ts) wraps that for the HTTP server: its `close()` stops accepting connections, calls the handler's `close()`, closes idle keep-alive connections and waits for the server to finish. The CLI calls it on SIGINT or SIGTERM, then exits.

## Middleware and routes

`createHandler` in [`adminx.ts`](src/adminx.ts) mounts these, in order. The paths are the defaults, relative to where the handler is mounted:

| Order | Path | Details |
| --- | --- | --- |
| 1 | `/mcp` | The [MCP endpoint](#mcp-server). It checks the `Host` and `Origin` headers first, then waits for `ready()`, so a refused request never touches the database. It reads request bodies itself, up to `api.bodyLimit`, so no body parser runs before it. |
| 2 | `/api` | A router of its own. It waits for `ready()`, parses JSON and URL-encoded bodies up to `api.bodyLimit` (100 kB by default), mounts one router per entity at `/<table>`, and answers anything else under `/api` with a JSON 404. |
| 3 | `/health-check` | `{ database: "up" }`, or a 503 with `{ database: "down" }` when `SELECT 1` fails. It doesn't wait for `ready()`. |
| 4 | `/api-docs` | Swagger UI, and the document at `/api-docs/openapi.json` (and at `/api-docs/swagger.json`, its old name) |
| 5 | `/llms.txt` | A markdown summary of the API for language models |
| 6 | `/admin` | The admin panel and its `config.json` |
| 7 | Error handler | Turns errors in AdminX's own routes into JSON |

Every part can be moved with its `path` option, and every part but the API can be turned off with `false`. Bodies are parsed only under the API path, so AdminX never parses bodies for the app's own routes. Requests for any other path go on to `next()`, so the app's routes keep working, and the app's errors never reach AdminX's error handler.

### The standalone server

[`createApp`](src/server.ts) wraps the handler in an Express app for `adminx start` and `startServer()`. An app that mounts `adminx()` itself doesn't get these, and brings its own:

| Order | What | Details |
| --- | --- | --- |
| 1 | Settings | `trust proxy` is `server.trustProxy`, `loopback` by default: `X-Forwarded-For` is trusted only from a proxy on the same machine. `x-powered-by` is off. |
| 2 | Request logger | Sets the `X-Request-Id` header and logs each request when its response finishes, unless `server.requestLog` is `false`. See [Logging](#logging). |
| 3 | CORS | Only when `server.cors` or `CORS_ORIGIN` names origins: `*`, or a list |
| 4 | Helmet | Standard security headers. The Content Security Policy leaves out `upgrade-insecure-requests`, so the admin panel works over plain HTTP on a LAN address. |
| 5 | Rate limiter | `server.rateLimit`: 1000 requests per IP address a minute by default, then a 429. `false` turns it off. |
| 6 | The handler | Mounted at the root |
| 7 | `GET /` | Redirects to the admin panel, or to the docs when the panel is off |
| 8 | Error handlers | A JSON 404 for any other path, then the JSON error handler |

`startServer(config, { port, host })` builds the app and awaits `ready()`, closing the handler and rejecting if that fails. Then it listens on `port` (`server.port`, `PORT`, or 8080) and `host` (`server.host`, `HOST`, or `localhost`).

### Entity routes

Each entity's router, from [`crud-routes.ts`](src/http/crud-routes.ts), has eight routes:

| Route | Validates | Calls |
| --- | --- | --- |
| `GET /api/<table>` | the query string, with `ListQuerySchema` | `crudService.findPage` |
| `GET /api/<table>/aggregate` | the query string, with `AggregateQuerySchema`. It's registered before `/:id`, which would otherwise take `aggregate` for an id | `crudService.aggregate` |
| `GET /api/<table>/export` | the query string, with `ExportQuerySchema`. It comes before `/:id` too | `crudService.exportRows`, and `sendCsv` streams what it returns |
| `GET /api/<table>/:id` | `:id`, with `IdParamsSchema`, and `include`, with `GetQuerySchema` | `crudService.findById` |
| `POST /api/<table>` | the body, with `CreateEntitySchema` | `crudService.create` |
| `POST /api/<table>/import` | the query string, with `ImportQuerySchema`. `readCsvBody` reads the file, and `readRecords` checks each row with `CreateEntitySchema` | `crudService.importRows` |
| `PATCH /api/<table>/:id` | `:id`, and the body with `UpdateEntitySchema` | `crudService.update` |
| `DELETE /api/<table>/:id` | `:id` | `crudService.delete` |

`validateRequest` in [`http-handler.ts`](src/http/http-handler.ts) parses each part of the request and stores the results in `res.locals.validated`. Handlers read only from there, never from `req.body`, `req.query` or `req.params`. Each handler is wrapped in `asyncHandler`, which passes a rejected promise to the error handler; Express 4 would otherwise leave the request hanging.

`validateRequest` doesn't read the query string from `req.query`, which depends on the host app's query parser: Express 5's default ignores brackets. `parseQuery` in [`query.ts`](src/http/query.ts) parses `req.url` itself instead. `price[gte]=10&role=admin` becomes `{ price: { gte: "10" }, role: "admin" }`, a repeated key becomes an array, and keys such as `__proto__` are dropped. So filters work the same in any app.

## From a definition to an endpoint

```mermaid
flowchart LR
  def["EntityDefinition<br/>defineEntity or a JSON file"] --> check["findEntityProblems"]
  check --> resolve["resolveEntity"]
  resolve --> ddl["generateTableDefinition"]
  ddl --> sync["syncEntityTables<br/>ready()"]
  sync --> pg[(Postgres)]
  resolve --> schemas["crud-schema.ts<br/>aggregate-schema.ts<br/>Zod schemas"]
  schemas --> models["generateCrudModels"]
  models --> routes["createCrudRouter<br/>/api/&lt;table&gt;"]
  models --> paths["registerCrudPaths<br/>OpenAPI paths"]
  schemas --> tools["entityTools<br/>MCP tools"]
  resolve --> describe["describeEntity<br/>describe_entities, llms.txt"]
  resolve --> panel["config.json<br/>admin panel"]
  routes --> service["CrudService"]
  tools --> service
  service --> pg
```

Everything starts from the definition. The REST routes, the OpenAPI document and the MCP tools all use the same Zod schemas, and both the routes and the tools call the same `CrudService`. `describe_entities`, `/llms.txt` and the admin panel all describe the same resolved entities. So a rule added to a definition applies to every surface, and the docs describe exactly what's validated.

### Entities that refer to each other

A field with `dbConfig.references` holds the id of a record of another entity ([Relations](../../docs/entities.md#relations)). What follows from that is worked out in one place, [`entities/references.ts`](src/entities/references.ts), for the API, the MCP tools, the docs and the admin panel alike:

| Function | Returns |
| --- | --- |
| `referencesOf(entity, entities)` | the fields that refer to other entities, each with its target and the name its record has in `include`, such as `author` for `author_id` |
| `referrersOf(entity, entities)` | the other side: the fields of any entity that refer to this one |
| `titleFieldsOf(entity)` and `titleOf(entity, record)` | the fields that name a record, and a record's name |
| `namedReferencesOf(entity, entities)` | the references whose records have a name, which lists can sort by |
| `searchesOf(entity, entities)` | what `search` looks in: text columns, and the names of related records |
| `describeDeletion(entity, entities)` | what deleting a record does to the ones that refer to it, in sentences |

They take all the entities, because a definition names the other one only by its key. So does everything that builds schemas, SQL or docs from an entity: pass the whole list along, or its references won't be found.

## Validation schemas

[`crud-schema.ts`](src/core/crud-schema.ts) and [`aggregate-schema.ts`](src/core/aggregate-schema.ts) build the Zod schemas from an entity's fields, and [`crud-model.ts`](src/core/crud-model.ts) groups the ones the REST API uses:

| Schema | Used for |
| --- | --- |
| `CreateEntitySchema` | `POST` bodies |
| `UpdateEntitySchema` | `PATCH` bodies |
| `GetQuerySchema` | the query string of `GET /api/<table>/:id`: `include`, and nothing for an entity that refers to no other. It ignores unknown parameters, as the endpoint always did |
| `ListQuerySchema` | the list endpoint's query string |
| `ListQueryDocsSchema` | the same query string in the API docs, with a parameter for each column and operator. It never parses requests |
| `ExportQuerySchema`, `ExportQueryDocsSchema` | the export's query string, and the same in the API docs: the list's without pages and `include` |
| `ImportQuerySchema` | the import's query string: `existing` |
| `AggregateQuerySchema` | the aggregate endpoint's query string |
| `AggregateQueryDocsSchema` | the same query string in the API docs. It never parses requests either |
| `IdParamsSchema` | the `:id` param, checked against the primary key's type (a uuid, or a whole number) |
| `EntitySchema` | a row, in the API docs |
| `ReadEntitySchema` | a row with the records that `include` can put into it, in the API docs |
| `EntityPageSchema` | the list response, `{ rows, total, page, pageSize }`, in the API docs |

The last three document responses. Nothing checks responses against them.

The MCP tools use the same builders, plus `generateIdSchema` for the id as a JSON value, `generateWhereSchema` for filters as typed JSON values, with the same operators, and `generateAggregateInputSchema` for the aggregate's arguments as JSON.

### How a field becomes a Zod type

`valueSchema` picks the type from the column:

| `dbConfig.type` | Accepts |
| --- | --- |
| `char`, `varchar`, `text` | a string of at most 1 character, at most 255, or any length |
| `smallint`, `integer` | a whole number within the column's range |
| `float` | a number |
| `boolean` | `true` or `false` |
| `date` | an ISO 8601 date, `YYYY-MM-DD` |
| `timestamp`, `timestamptz` | an ISO 8601 date-time, with an optional offset, or a date |
| `uuid` | a UUID |
| `jsonb` | any JSON value |

Two input types narrow it: a `select` on a text column takes one of its `selectOptions` values, and a `multi-select` takes an array of them, keeping each value once.

`inputSchema` adds the field's own rules. When a value is parsed, they apply in this order:

1. A `nullable` field accepts `null`, or no value at all, and skips the steps below.
2. `saveOptions.trim` trims a string.
3. The value is checked against its type. A `required` string can't be empty, and a `required` multi-select needs at least one option.
4. The [rules](../../docs/entities.md#rules) in `saveOptions`, such as `min` and `pattern`, are checked by `brokenRules` in [`entities/rules.ts`](src/entities/rules.ts), which the admin panel's forms use too. Each broken rule is a message of its own.
5. If none is broken, `saveOptions.validate` runs on the checked value. If it returns `{ error }`, or throws, parsing fails with that message.
6. `saveOptions.transform` changes the value.
7. A `jsonb` value becomes JSON text, because node-postgres would send a JavaScript array as a Postgres array literal.

`describeField` writes each field's description from its label, its help text, whose id it holds, whether the server sets it, and its format, and `ruleKeywords` states its rules as JSON Schema keywords, such as `minimum`. The OpenAPI document and the MCP tool schemas both show them. `describeRules` puts the rules in words, for `/llms.txt` and the Markdown reference.

### Create, update and list

- **Create** takes every column except those the database sets (`autoTimestamp`). A generated primary key (uuid, integer or smallint) is optional, and every other column is required unless it's `nullable` or has a `default`, which `CrudService` fills in for REST, MCP and imports alike. The schema only says so, with the `default` keyword. Keys that aren't columns are dropped.
- **Update** takes any of the create fields except the primary key, and at least one of them. The MCP tool parses it strictly, so an unknown key is an error rather than dropped.
- **List** takes these query parameters. Any other parameter is a 400, so a typo can't silently match every row.
  - **Column filters:** a bare value matches exactly, and operators in brackets, such as `price[gte]=10`, compare in other ways ([the operators](../../docs/api.md#filters)). `parseQuery` turns the brackets into an object, and `filterSchema` reads a bare value as the column's default operator (`eq`, or `has` for a multi-select), so the handler always gets `{ price: { gte: 10 } }`. Values arrive as text and are parsed by column type: `true` or `false`, a whole number, a number, a UUID, or a date. `in` and `has` take at most 100 values, separated by commas or in repeated parameters. `filterOperators` in [`entities/columns.ts`](src/entities/columns.ts) decides which operators a column takes, and any other operator is a 400 that lists them. A column named like a list parameter can't be filtered.
  - **`page`:** starts at 1.
  - **`pageSize`:** 25 by default, 100 at most.
  - **`sort`:** column names separated by commas, at most five, each prefixed with `-` to sort descending. Any column but `jsonb` can be sorted. The name of a related record, such as `author`, sorts by what that record is called.
  - **`search`:** text of at most 200 characters, matched case-insensitively against the text columns and the names of related records. Entities with neither don't take it.
  - **`include`:** the names of related records to put into each row, separated by commas. Only entities that refer to others take it.

### Aggregate

`GET /api/<table>/aggregate` takes the list's column filters and `search`, plus these ([the API guide](../../docs/api.md#aggregating)):

- **`groupBy`:** at most 3 columns, separated by commas, each once. Any sortable column can be grouped, and a date column can be grouped by period, as in `created_at:month`: `year`, `quarter`, `month`, `week` or `day`.
- **`sum`, `avg`, `min`, `max`:** columns separated by commas, at most 10 for each. `sum` and `avg` take number columns, and `min` and `max` take numbers and dates. An entity gets only the functions it has columns for.
- **`sort`:** `count`, a grouped column, or a function of a column such as `sum.price`, at most five, each prefixed with `-` to sort descending. A column that isn't grouped is a 400.
- **`limit`:** 100 groups by default, 1000 at most.
- **`include`:** related records to put into each group. Their columns have to be grouped.
- **`timeZone`:** `UTC` or an IANA name with an area, that `Intl.DateTimeFormat` knows, for the date periods of `timestamptz` columns. Only entities with date columns take it.

A column named like one of these parameters can't be filtered here, although the list endpoint can filter it. `checkAggregate` applies the rules that span parameters, such as intervals only on date columns, to both the query string and the MCP tool's input.

The admin panel imports `isSortable` and `searchesOf` from `adminxjs/entities`, which is [`src/entities/`](src/entities/), so the API and the panel offer the same sorts and searches. The filter operators are defined there too, and so is `COLUMN_INPUT_TYPES`: the inputs that can edit each column type, the default first, which `defineEntity` and the designer both use.

## The CRUD service

[`crud-service.ts`](src/core/crud-service.ts) holds all the SQL. `createHandler` creates one `CrudService` for each handler, with the handler's database, entities, logger and `exposeErrors` setting. Each method returns a `ServiceResponse`, and database errors become failure responses rather than exceptions.

| Method | SQL | Responds with |
| --- | --- | --- |
| `findAll(entity, query)` | `SELECT * … WHERE … ORDER BY …`, with `LIMIT` and `OFFSET` when `query.limit` is set | the rows |
| `count(entity, query)` | `SELECT COUNT(*) … WHERE …` | the number of matching rows |
| `findPage(entity, query)` | `findAll` and `count`, in parallel | `{ rows, total, page, pageSize }` |
| `exportRows(entity, query)` | `SELECT … WHERE … ORDER BY … LIMIT`, once for every 2,000 rows | an async iterable of batches of rows |
| `aggregate(entity, query)` | `SELECT <groups>, COUNT(*), SUM(…) … WHERE … GROUP BY … ORDER BY … LIMIT`, or one row without groups | `{ groups, hasMore }` |
| `findById(entity, id, { include })` | `SELECT * … WHERE "<primary key>" = $1` | the row, or 404 |
| `create(entity, data)` | `INSERT … RETURNING *`, or `INSERT … DEFAULT VALUES` when no column is given | 201 and the row |
| `importRows(entity, records, { update })` | one `INSERT … SELECT … FROM jsonb_populate_recordset(…, $1)`. When `update` is set, an `UPDATE` in the same statement comes first, and the `INSERT` is for the others | `{ created, updated }` |
| `update(entity, id, data)` | `UPDATE … SET … RETURNING *`, which also sets every `autoTimestamp: "update"` column to `now()` | the row, or 404 |
| `delete(entity, id)` | `DELETE … RETURNING *` | `null`, or 404 |

- **Filters** become one condition per operator, each value a parameter: `=` for `eq`, `IS DISTINCT FROM` for `ne` (so empty values match), `>`, `>=`, `<` and `<=`, `= ANY($n)` with an array for `in`, an escaped `ILIKE` for `contains`, `@> $n::jsonb` with JSON text for `has`, and `IS NULL` or `IS NOT NULL` for `null`, and for `eq` or `ne` with a `null` value. `filterConditions` skips columns the entity doesn't have and operators a column doesn't take: the schemas refuse them first, so this is a second line of defence.
- **Search** binds one `ILIKE` parameter, shared by every text column. `escapeLike` escapes `%`, `_` and `\` in it, so they match literally. For each entity whose records have a name, it adds `"author_id" IN (SELECT "r"."id" FROM "users" AS "r" WHERE …)`. A name of several fields is searched as one text, so "ada love" finds Ada Lovelace.
- **Order** is the sort columns, then the primary key. That keeps pages stable: consecutive pages never overlap or skip rows. To sort by a related record's name, `selectRows` joins its table to the rows that the filters leave, under a fixed alias such as `"r0"`, so a table can refer to itself.
- **Related records** are read after the rows, with `SELECT * … WHERE "id" = ANY($1)`: one query for each table that `include` leads to, however many rows there are. `withRecords` puts them into the rows, and `null` where there's none. They're one level deep: a record comes as it is on its own.
- **Aggregates** group by quoted columns, or by `to_char(date_trunc('<period>', "<column>"), 'YYYY-MM-DD')` for a date period (with `"<column>" AT TIME ZONE $n` for a `timestamptz` column when the query has a `timeZone`; Postgres's error for a name only Node knows is a 400), and select `COUNT(*)` and the requested `SUM`, `AVG`, `MIN` and `MAX`. Periods and functions come from fixed tables in the service, and the result columns get generated aliases (`g0`, `a0`), so the only names from a request in the SQL are column names through `quoteIdent`, after the schema has checked them. Groups are ordered by the sort keys, then the grouped columns, and the query asks for one group more than the limit to set `hasMore`. node-postgres returns COUNT, and SUM and AVG of integers, as text, so they're turned into numbers.
- **Paging:** the REST list asks for `LIMIT pageSize OFFSET (page - 1) * pageSize`. The MCP list tool asks for one row more than its limit, to learn whether another page exists.

- **Exports** don't use `OFFSET`, which gets slower with every page. Each batch asks for the rows after the last one of the batch before, by the sort columns and the primary key (`afterCondition`). The first batch is read before the response starts, so its errors still get a status of their own. Times are selected as text, with every digit the database has.
- **Imports** are one statement, so Postgres saves all of the file or nothing, on any `Queryable`. Before it, ids that are whole numbers move the column's sequence forward, so that Postgres doesn't generate one of them later.
- **Columns** that the definition doesn't have are dropped from every row (`ownColumns`), so the table can have some that nobody should see.

### Keeping SQL safe

Request data never becomes part of the SQL text:

- Table and column names come only from definitions, through `quoteIdent()` in [`sql.ts`](src/core/sql.ts). It throws on anything but a plain identifier, then double-quotes it.
- Values are always bound parameters (`$1`, `$2` and so on), including `LIMIT`, `OFFSET` and search text.
- Before building a query, `columnEntries` drops every key that isn't one of the entity's columns, even though validation already did. For writes, it also drops the columns the database fills in.
- The tests assert the exact SQL text and parameters of each operation.

Keep these rules in any code you add. [Architecture](../../docs/architecture.md#keeping-sql-safe) explains them in more detail.

### Database errors

`toFailure` maps Postgres error codes to statuses:

| Code | Meaning | Status |
| --- | --- | --- |
| `23505` | a unique value already exists | 409 |
| `23503`, `23001` | a column refers to a record that isn't there, or others still refer to the one to delete | 409 |
| `22001` | a value is too long | 400 |
| `22003` | a number is out of range | 400 |
| `22007`, `22008` | a date or time is invalid | 400 |
| `22P02` | a value has the wrong format | 400 |
| `23502` | a required value is missing | 400 |
| `23514` | a check constraint failed | 400 |
| anything else | | 500 |

For a 400 or 409, `errorsFor` names the columns at fault in `responseObject.errors` when Postgres reports them. For a unique violation, those are the key's columns, read from the error detail (`Key (sku, warehouse)=(…) already exists.`). For other errors, it's the error's own column.

Postgres's own message for a foreign key names tables and constraints. So `missingRecord` says which id was wrong instead, as in `doctor_id: No doctor has the id "…"`, and `stillReferredTo` says what keeps a record from being deleted, as in `Can't delete this doctor: appointments still refer to it. Change or delete those first.` The second one also names tables that AdminX doesn't have. A refused deletion is a `23503`, but from Postgres 18 on it's a `23001` when a foreign key says `ON DELETE RESTRICT`, as one that people made themselves can.

A 500 is logged as `<operation> failed`. Its message includes the database's message when `exposeErrors` is on, which is the default unless `NODE_ENV` is `production`. Otherwise it's "Internal server error".

## Responses and errors

Every response uses the same envelope, a [`ServiceResponse`](src/core/service-response.ts):

```json
{ "success": true, "message": "Records found", "responseObject": { "rows": [], "total": 0, "page": 1, "pageSize": 25 }, "statusCode": 200 }
```

Build one with `ServiceResponse.success(message, data, status = 200)` or `ServiceResponse.failure(message, data, status = 400)`, and send it with `handleServiceResponse(response, res)`, which also sets the HTTP status.

- **Invalid input:** `validateRequest` answers 400 with a message such as `Invalid input: name: Name too short; is_active: Required`, for a new user whose name is "A" and who has no `is_active`. `responseObject.errors` lists the same problems one by one, each as `{ in, path, message }`, where `in` is `params`, `query` or `body`. The [API guide](../../docs/api.md#errors) documents the format for clients.
- **Unknown routes under the API path:** 404, with a message such as `Route not found: GET /api/nope`. The URL includes the mount path. Other paths belong to the app, and the standalone server answers them with the same JSON 404.
- **Database unavailable:** 503, `The database isn't available. Check that Postgres is running and DATABASE_URL points at it.`, while `ready()` fails.
- **Malformed or oversized JSON:** 400 or 413, with the body parser's message.
- **Too many requests:** 429, from the standalone server's rate limiter.
- **Anything else uncaught:** 500, from [`jsonErrorHandler`](src/http/error-handler.ts). The error is logged, and the message is only the status's reason phrase.

Write messages that say what to fix. People and AI agents read them, and an agent uses them to correct its next call ([AI principles](../../docs/ai.md#principles)).

## API docs

[`generateOpenApiDocument`](src/openapi/document.ts) builds an OpenAPI 3.0 document, from a new registry each time it's called. It holds:

- the health check, which `registerHealthPath` in [`health.ts`](src/http/health.ts) documents, unless it's turned off
- six operations per entity, which [`registerCrudPaths`](src/openapi/paths.ts) documents, tagged with the entity's plural name

It needs no database. `createHandler` builds the document once and keeps it as `handler.openapi`, and `adminx generate openapi` writes it to a file. Its `info` comes from the `docs` option: `title` ("AdminX API" by default), `description`, and `version`, which is the app's API version, "1.0.0" by default, not the package's.

The request and response schemas are the Zod schemas above, converted by [zod-to-openapi](https://github.com/asteasolutions/zod-to-openapi), so the docs can't drift from the validation. 400 and 409 responses document `responseObject.errors`.

The list and aggregate endpoints are the exception: their query strings are documented by `ListQueryDocsSchema` and `AggregateQueryDocsSchema`, which list every filter operator as its own parameter, such as `price` and `price[gte]`. OpenAPI can't describe operators that take lists inside one object parameter (its `deepObject` style), and Swagger UI would fill such a parameter with an example of every operator. The docs schemas are built from `filterOperators` and the same value schemas, and a test checks the document's parameters.

[`docs-ui.ts`](src/openapi/docs-ui.ts) serves Swagger UI at `/api-docs/`, and redirects `/api-docs` there so the page's relative links resolve. The redirect is relative and never repeats the request's path, which could name another site. It serves the document at `/api-docs/openapi.json`, with the mount path as its `servers` URL. The page has no inline scripts, so it works under a strict Content Security Policy: `swagger-initializer.js` starts Swagger UI. Swagger UI's own files come from `swaggerUiDir()` in [`assets.ts`](src/assets.ts), are read once, and are served with a one-day cache. Every response, the document included, gets the headers that `docsSecurityHeaders` in [`security-headers.ts`](src/http/security-headers.ts) builds, as the admin panel's do; `docs.contentSecurityPolicy` adds sources to the policy, or turns it off. An e2e test runs **Try it out** under the policy, and fails on any violation.

Each operation's `operationId` is the name of its MCP tool, such as `users_list` or `users_aggregate`, and the health check's is `health_check`. A test checks that they're unique and match the tools.

[`llms-txt.ts`](src/openapi/llms-txt.ts) serves `/llms.txt`, a markdown summary of the API for language models ([llms.txt](https://llmstxt.org)). `generateLlmsTxt` builds it from `describeEntity`, the same description of each entity that the MCP tool `describe_entities` returns, so the two can't disagree. Both give REST paths with the mount path included. Its links are paths on the server, mount path included, so it never echoes a request's `Host` header. It leaves out the docs and MCP links when those parts are off.

`adminx generate docs` writes a static copy: the Swagger UI page with the document inlined, so it also works opened from disk, `openapi.json`, and a Markdown reference from `generateReference` in [`reference.ts`](src/openapi/reference.ts).

## MCP server

[`src/mcp/`](src/mcp/) serves the [MCP server](../../docs/mcp.md) at `/mcp`:

- **Transport** ([`handler.ts`](src/mcp/handler.ts)): MCP over Streamable HTTP, without sessions, through the SDK's `createMcpHandler` and `toNodeHandler`. It speaks the 2026-07-28 protocol, and serves 2025-era clients through the SDK's stateless fallback. Request bodies are limited to `api.bodyLimit`, as REST bodies are. When the app parses JSON before AdminX, with `app.use(express.json())`, the request stream has already been read, so the handler passes the parsed body to the SDK instead.
- **Security:** `hostHeaderValidation` and `originValidation` answer only to the hosts in `mcp.allowedHosts` (by default `MCP_ALLOWED_HOSTS`, or `localhost`, `127.0.0.1` and `[::1]`), and refuse other requests with a 403. That stops DNS rebinding: a web page whose own hostname points at 127.0.0.1 can't drive the endpoint. Clients that aren't browsers send no `Origin`, and pass. There's no authentication yet ([#27](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/27)).
- **Tools** ([`server.ts`](src/mcp/server.ts)): `describe_entities`, plus `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete` for each entity. `createMcpServerFactory` builds the tool schemas once, when the handler is created. Each request then gets a fresh `McpServer` that registers them. The server reports the package's `VERSION`, and instructions that tell the model to call `describe_entities` first.
- **Resources** ([`server.ts`](src/mcp/server.ts)): `adminx://openapi.json` is the handler's OpenAPI document, registered only when the docs are on. It goes through `documentAt`, as `/api-docs/openapi.json` does, so both carry the same server URL. The SDK builds its request from `req.url`, which Express strips of the mount path, so `handler.ts` keeps the mount path (`req.baseUrl`) in an `AsyncLocalStorage` while it handles the request, and hands it to the factory. `adminx://entities/{table}` is a resource template, listed once per entity, that returns the entity as JSON, as `config.json` gives it to the admin panel.
- **Schemas** ([`tool-schema.ts`](src/mcp/tool-schema.ts)): `toolSchema` adapts a Zod schema to the Standard Schema interface that the SDK takes. The tool listing gets JSON Schema, from zod-to-openapi's OpenAPI 3.1 output, which is JSON Schema 2020-12. Each call is checked by the Zod schema itself, so tool arguments follow the same rules as request bodies.
- **Results:** a success returns the data twice, as text and as `structuredContent`. Before that, it goes through a JSON round trip, so values serialize as they do in REST. A failure is a tool result with `isError: true` and the service's message, not a protocol error, so the model reads it and can retry.

Like the API, the endpoint waits for `ready()`, and answers 503 while the database is unavailable.

The tools differ from REST in three ways:

- Unknown fields are rejected rather than dropped.
- Filters are typed JSON values, in `where`: `{ "price": 10 }`, or operators such as `{ "price": { "gte": 10 } }`. `describe_entities` lists each field's operators.
- Paging uses `limit` (50 by default, 200 at most) and `offset`. Results include `hasMore`, and `nextOffset` when more rows match.

For entities that refer to each other, `describeEntity` lists what a field refers to in `references`, and the fields that refer to the entity in `referencedBy`. The description of a delete tool ends with `describeDeletion`, so an agent knows what else would go before it calls the tool.

## The admin panel

The panel's source is [`packages/admin-ui`](../admin-ui/), a React app built with Vite. This package serves its build: [`admin-ui.ts`](src/http/admin-ui.ts) mounts it at `/admin`.

- **`config.json`:** the first thing the panel loads, an `AdminUiConfig`. It holds the title, the package version, the absolute path of every part (mount path included, `null` when off), and the resolved entities as JSON. Functions such as `saveOptions.validate` don't survive JSON, so they run only on the server.
- **Files:** the build, from `adminUiDir()` in [`assets.ts`](src/assets.ts). Files in `assets/` have a content hash in their names and are cached for a year, and the others for an hour.
- **Pages:** every other `GET` gets `index.html`, with a `<base href>` for the path it's served at, so the panel's relative links resolve from any page, such as `/admin/books/list`. The panel is built with relative links (Vite's `base: "./"`), so it works under any mount path.
- **Not built:** without a build, every page is a 503 that says how to build it.
- **Security headers:** every response, `config.json` and the files included, gets the headers that `adminSecurityHeaders` in [`security-headers.ts`](src/http/security-headers.ts) builds when the config is resolved: a Content Security Policy that allows only the panel's own scripts, styles, images and server, with `frame-ancestors 'none'`, plus `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` and others. They replace what the host app set, since the panel knows what it needs. `admin.contentSecurityPolicy` adds sources, or turns the policy off; bad directive names and sources fail at startup. An e2e test opens every page, a select, a menu, both dialogs and a toast under the policy, and fails on any violation the browser reports.

In development, the panel's Vite dev server serves it at http://localhost:3000/admin, adds the same `<base href>`, and proxies `config.json`, `/api`, `/api-docs`, `/mcp` and `/health-check` to the API on port 8080. `ADMINX_API_URL` changes where they go.

## The CLI

[`cli/index.ts`](src/cli/index.ts) is the `adminx` binary. The package installs it under a second name, `adminxjs`, which is what `npx adminxjs init` runs in a project that doesn't have the package yet. It parses its arguments with Node.js's `parseArgs`, loads `.env`, and runs the command. [CLI](../../docs/cli.md) documents the commands and options for users.

| Command | Does |
| --- | --- |
| `adminx init` | Writes `adminx.config.ts` and `entities/products.ts`, or `.mjs` files with `--js`, and adds `DATABASE_URL` to `.env` unless it's set. It keeps existing files unless you pass `--force` ([`init.ts`](src/cli/init.ts)). |
| `adminx pull` | Writes a definition for each table that the project has none for, and a config if there's none ([Pulling definitions](#pulling-definitions)) |
| `adminx dev` | Runs `adminx start` in a child process, and starts it again 150 ms after a source file, a JSON file or a `.env` file in the working directory changes. When the CLI runs from source, it also watches AdminX's own `src/`. It ignores `node_modules`, `dist` and other build folders. A new process gets a fresh module cache and database pool each time ([`dev.ts`](src/cli/dev.ts)). |
| `adminx start` | Calls `startServer()`, prints the addresses, and closes the server on SIGINT or SIGTERM |
| `adminx migrate` | Changes the tables to match the definitions once the person agrees, or writes the SQL with `--dry-run` or `--out` ([Migrations](#migrations)) |
| `adminx generate openapi` | Writes the OpenAPI document to `openapi.json`, to `--out <file>`, or to standard output with `--out -` |
| `adminx generate docs` | Writes static docs to `api-docs/` or `--out`: Swagger UI, `openapi.json` and a Markdown reference |
| `adminx generate sql` | Prints the `CREATE TABLE` and `CREATE INDEX` statements for an empty database, or writes them to `--out` |
| `adminx check` | Checks the config and every definition, and lists each entity's path and where the other parts are served, or every problem it found. It needs no database. |
| `adminx mcp` | Serves the [builder](#the-builder) to the MCP client that started it, until the client closes standard input ([`mcp.ts`](src/cli/mcp.ts)) |

`start`, `generate` and `check` live in `index.ts`.

[`load.ts`](src/cli/load.ts) prepares every command but `init`:

- **Environment:** `loadEnv` loads `.env` from the working directory, or the file named by `--env-file`, with `process.loadEnvFile`. Variables already set win.
- **Config:** `loadConfig` finds `adminx.config.ts` (or `.mts`, `.cts`, `.js`, `.mjs` or `.cjs`), or the file named by `--config`, and imports it with [jiti](https://github.com/unjs/jiti), which compiles TypeScript as it loads, with a fresh module cache each time. Its default export is the config, or a function that returns it. Paths in its `entities` become absolute, from the config file's folder. An `EntityDefinitionError` from an imported definition is printed without a stack, since its message says what to fix.
- **One copy of AdminX:** jiti aliases `adminxjs` and `adminxjs/entities` to the modules the CLI itself runs, so the config and the CLI use the same code even when several copies are installed. From source, the aliases point at `src/`, and `@/` does too.

Errors the user can fix are `CliError`s, printed in red without a stack trace. A database error gets a hint to check `DATABASE_URL`. Either way, the process exits with status 1. [`output.ts`](src/cli/output.ts) colors output only on a terminal, and `runCommand` suggests commands for the package manager that ran the CLI, such as `pnpm adminx` or `npx adminx`.

### Migrations

[`src/migrate/`](src/migrate/) finds out what it takes to make the tables match the definitions, for the startup and for `adminx migrate` ([`cli/migrate.ts`](src/cli/migrate.ts)). [Migrations](../../docs/migrations.md) documents it for users.

- **Reading:** `readLiveTables` gets the tables that the entities name from Postgres's catalog, with their columns, indexes and foreign keys.
- **Comparing:** `compareTables` returns each table's changes and notes. It queries nothing, so its tests need no database. A `Change` says what it does in words, and has its SQL and its `checks`: what to ask the database before it can be made. Each step works on a draft of the table that the steps before it have updated, so a column that was renamed or filled in is seen as it will be.
- **Foreign keys:** the tables are compared in the order that they can be created in (`inCreationOrder`), so a new table's foreign keys are part of its `CREATE TABLE`. The others need the changes of both tables first, such as a new type for the id, so they're marked `afterAll`, and `inOrder` puts them last. That's also how two new tables can refer to each other.
- **Checking:** `planMigration` runs the checks. A change that can't be made gets a `problem`: the reason, and solutions that say exactly which option to add or what to write in the definition.
- **Applying:** `applyMigration` makes every change in one transaction. It first takes a lock that other migrations wait for, and reads the tables again. If they aren't as they were when the person agreed, it changes nothing, and the command compares them again.
- **At startup:** `syncEntityTables` makes only the changes marked `automatic`: creating a table, with its foreign keys, and creating an index whose columns are there already. A unique index that the rows don't allow is only logged. When Postgres refuses a table because of what it refers to, such as one that belongs to another user, the change's `otherwise` creates the table without the foreign keys, and they're logged.

When you change this code:

- Names from definitions go through `quoteIdent`. Names that were read from the database can hold any characters, so they go through `quoteExisting`. Values, such as the one for `--fill`, are bound as parameters. `toSql` writes them into the text only to show it or to save it to a file.
- People can run the printed SQL in another database, or later. So the SQL itself has to fail where a check would refuse: see `failOn` in [`column-types.ts`](src/migrate/column-types.ts).
- Never delete a column, a table or a value that the person didn't ask to delete.
- A foreign key that the definition doesn't mention stays too, since people add their own. A note says how to remove it. Only one that would be in the way is dropped: when the definition refers to something else, or gives the column a type that the ids can't have.

### Pulling definitions

[`src/pull/`](src/pull/) turns tables into definitions, for `adminx pull` ([`cli/pull.ts`](src/cli/pull.ts)). [Use a database you already have](../../docs/existing-database.md) documents it for users.

- **Reading:** `readFoundTables` builds on `readLiveTables`, and adds what a migration doesn't need: enums, domains, defaults, comments, and whether the user may read the table. It reads only Postgres's catalog. The one query on the tables themselves is for the lowest and highest id of those with a `bigint` id.
- **Converting:** `toDefinitions` queries nothing, so its tests need no database. It drafts every table first, and then the references, because a table can refer to one that comes later or is skipped.
- **Checking:** `pullTables` runs `findEntityProblems` on the result, together with the project's own definitions. A definition that AdminX would refuse is dropped, with the reason, and the others are made again without references to it. It also runs `compareTables`, so that `pull` can say what `adminx migrate` would change in the table, which should be nothing.

When you change it, never leave something out without a note, and don't write to the database.

### The builder

[`src/builder/`](src/builder/) is the MCP server behind `adminx mcp`. [Builder MCP server](../../docs/builder.md) documents it for users.

- **Reading the project:** every tool call loads the config again, so the agent sees the project as it is now, and a mistake in it is a tool error rather than a server that doesn't start. `readProject` uses `findDefinitions`, which returns definitions that `loadEntities` would refuse.
- **Previewing:** `previewDefinitions` checks the new definitions together with the project's others, which they can refer to, and compares what `columnDefinitions` and `indexDefinitions` make of each one before and after. When a file can't be read, a reference to an entity that isn't there is no problem: it may be in that file. A preview's id is a hash of the files it would write and what they hold now.
- **Applying:** `apply_preview` makes the preview again and refuses if its id is different, so what's written is what the person saw. It runs again after the person's answer: the question is an `inputRequired` result, which the SDK also turns into an elicitation request for clients on the 2025 protocol.
- **The question** (`approvalQuestion`) may hold only file names, column names and SQL. Never add text from the agent to it, such as a label or a description: that could mislead the person who approves.
- **Standard output** carries the protocol, so `cli/mcp.ts` points `console` at standard error before it loads a config.

In this repository, the playground's `dev` script runs the CLI from source: `tsx --tsconfig ../packages/adminx/tsconfig.json ../packages/adminx/src/cli/index.ts dev`. The child process that `dev` starts gets tsx's loader through `process.execArgv`. The playground's `start` and `check-entities` scripts run the built binary instead.

## Configuration

[`config.ts`](src/config.ts) defines `AdminxConfig`, the one argument of `adminx()` and the default export of `adminx.config.ts`. `defineConfig` only type-checks one. [Configuration](../../docs/configuration.md) documents the options for users.

- `resolveConfig` fills in every default and checks the config. The rest of the code reads its result, a `ResolvedConfig`, and never `AdminxConfig`, so each default lives in one place.
- The `server` options apply only to the standalone server.
- A few defaults come from environment variables, read only when the config doesn't set the option:

| Variable | Read in | Default for |
| --- | --- | --- |
| `DATABASE_URL` | [`core/database.ts`](src/core/database.ts) | `database`. node-postgres's `PG*` variables work too. |
| `MCP_ALLOWED_HOSTS` | [`config.ts`](src/config.ts) | `mcp.allowedHosts`, as a comma-separated list |
| `NODE_ENV` | [`config.ts`](src/config.ts) | `exposeErrors`, which is off when it's `production` |
| `PORT`, `HOST` | [`server.ts`](src/server.ts) | the standalone server's port (8080) and host (`localhost`) |
| `CORS_ORIGIN` | [`server.ts`](src/server.ts) | `server.cors`, as a comma-separated list |

The library never reads a `.env` file. The CLI loads one ([The CLI](#the-cli)), and an app that mounts `adminx()` loads its environment its own way. The playground's [`.env.example`](../../playground/.env.example) matches the Compose database.

To add an option:

1. Add it to `AdminxConfig`, with a doc comment that gives its default.
2. Resolve it in `resolveConfig`, and read it from the `ResolvedConfig`.
3. Test it in [`adminx.test.ts`](src/__tests__/adminx.test.ts), and document it in [docs/configuration.md](../../docs/configuration.md).

## Logging

[`logger.ts`](src/logger.ts) defines `Logger`: `info(message)`, `warn(message, error?)` and `error(message, error?)`. The `logger` option takes one, so an app can send AdminX's messages to its own logging, or `false` to turn them off. The default, `consoleLogger`, writes to the console with an `[adminx]` prefix.

AdminX logs little: `Database tables ready: …`, tables that don't match their definitions, lost idle connections, failed MCP requests, tables it couldn't prepare, and the errors behind 500 responses. Pass the error as the second argument, so that its stack is kept: `logger.error("What failed", error)`.

The standalone server also logs each HTTP request, with [`request-logger.ts`](src/http/request-logger.ts): one line when its response finishes, such as `GET /api/users 200 12ms 9b1d…`, with the method, URL, status, response time and request id. Responses of 500 and up are logged with `error`, the rest with `info`; a connection that closes before its response finishes, such as a client that gave up, logs `closed` instead of a status. Headers aren't logged, so credentials and cookies never are. The id is also sent back in the `X-Request-Id` header: a request that arrives with an `X-Request-Id` of up to 128 letters, digits, `_`, `-`, `.` or `:`, such as one set by a proxy, keeps it, and any other gets a new UUID. `server.requestLog: false` turns it off. An app that mounts `adminx()` itself logs requests its own way.

## Testing

The tests use [Vitest](https://vitest.dev) and live in `__tests__/` folders next to the code. Run `pnpm test`. They need no database: code that runs queries takes the database as an argument, so a test passes a fake one. A `CrudService` takes anything with a `query(text, values)` method:

```ts
const query = vi.fn();
const crudService = new CrudService({ query: (text, values) => query(text, values) });

it("filters by column", async () => {
  query.mockResolvedValue({ rows: [] });
  await crudService.findAll(ProductEntity, { filters: { stock: 3 } });
  expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE "stock" = $1 ORDER BY "id"', [3]);
});
```

For HTTP tests, [`helpers.ts`](src/__tests__/helpers.ts) has `createTestApp(query, config)`, which mounts `adminx()` in an Express app with the example entities, `fakeDatabase(query)`, `syncTables: false` and `logger: false`, and `listen(app)`, which starts an app on a free port of 127.0.0.1:

```ts
const query = vi.fn();
const { app } = createTestApp((text, values) => query(text, values));
const { baseUrl, close } = await listen(app);
```

| File | Covers | How |
| --- | --- | --- |
| [`adminx.test.ts`](src/__tests__/adminx.test.ts) | The middleware: mount paths, table sync, 503s and retries, the MCP endpoint's host check and body limit, the docs and `config.json` under a mount path, parts turned off, path clashes, and the standalone server's headers and CORS | Mounts `adminx()` in an Express app, and calls it with `fetch` |
| [`crud-routes.test.ts`](src/__tests__/crud-routes.test.ts) | The REST routes, validation and `responseObject.errors` | Starts `createTestApp` on a free port, and calls it with `fetch` |
| [`sql-safety.test.ts`](src/__tests__/sql-safety.test.ts) | That request data never reaches SQL text: every REST endpoint and MCP tool, with hostile values, column names, operators, sort keys and groups, fixed and generated with [fast-check](https://fast-check.dev) | Checks the text of every query the fake database gets: only the SQL `crud-service.ts` writes, the entity's quoted names, and a `$n` for each value. Refused requests must run no query |
| [`timestamps.test.ts`](src/__tests__/timestamps.test.ts) | `dbConfig.timestamps` and `autoTimestamp`, from definition to SQL | Checks the DDL, schemas and queries |
| [`crud-service.test.ts`](src/core/__tests__/crud-service.test.ts) | The SQL and parameters for each operation, and error mapping | Calls a `CrudService` and asserts the exact query |
| [`csv.test.ts`](src/core/__tests__/csv.test.ts) | Reading and writing CSV, and formulas | Unit tests, and random cells with fast-check |
| [`import-csv.test.ts`](src/core/__tests__/import-csv.test.ts) | What each cell becomes, and every message about a file | Calls `readRecords` |
| [`csv.test.ts`](src/http/__tests__/csv.test.ts) | The export's and import's requests: headers, limits, encodings, and downloads that break off | Calls an app with `fetch` |
| [`definitions.test.ts`](src/pull/__tests__/definitions.test.ts) | What `adminx pull` makes of each type, key, index and name, and its notes | Converts tables from [`found.ts`](src/pull/__tests__/found.ts) |
| [`crud-schema.test.ts`](src/core/__tests__/crud-schema.test.ts) | The schemas for every column type and field option, filters, `where` and `describeField` | Parses sample input |
| [`aggregate-schema.test.ts`](src/core/__tests__/aggregate-schema.test.ts) | The aggregate query string and MCP input, and their messages | Parses sample input |
| [`table-definition.test.ts`](src/core/__tests__/table-definition.test.ts) | Table and index DDL | Compares the SQL text |
| [`sync-tables.test.ts`](src/core/__tests__/sync-tables.test.ts) | What AdminX creates at startup, and what it only logs | Passes a fake database, with tables from [`live.ts`](src/migrate/__tests__/live.ts) |
| [`defaults.test.ts`](src/__tests__/defaults.test.ts) | Default values from the definition to the table, creates, imports, the API docs and the MCP tools | Calls the API with a fake database |
| [`compare.test.ts`](src/migrate/__tests__/compare.test.ts) | Every change `adminx migrate` can make, its SQL, its checks and its messages | Compares definitions with tables from `live.ts` |
| [`column-types.test.ts`](src/migrate/__tests__/column-types.test.ts) | Which column types hold each other's values, and which can become each other | Unit tests, over every column type |
| [`migration.test.ts`](src/migrate/__tests__/migration.test.ts) | Checks, the lock, the transaction, and `toSql` | Passes a fake database |
| [`requests.test.ts`](src/migrate/__tests__/requests.test.ts) | `--rename`, `--fill` and `--drop`, and their messages | Unit tests |
| [`database.test.ts`](src/core/__tests__/database.test.ts) | The parsers for `DATE`, `TIMESTAMP`, `TIMESTAMPTZ`, `BIGINT` and `NUMERIC`, pools passed in, transactions, descriptions, and the message when no database is set | Calls `createDatabase` with a fake pool |
| [`sql.test.ts`](src/core/__tests__/sql.test.ts) | `quoteIdent` and `escapeLike` | Unit tests |
| [`define.test.ts`](src/entities/__tests__/define.test.ts) | `defineEntity`'s defaults, and the names it makes | Unit tests |
| [`check.test.ts`](src/entities/__tests__/check.test.ts) | Every problem `findEntityProblems` finds, its message and its place | Checks definitions with mistakes, and random ones made by [`arbitrary-definition.ts`](src/entities/__tests__/arbitrary-definition.ts) with fast-check: it must never throw, and what it accepts must work |
| [`schema.test.ts`](src/entities/__tests__/schema.test.ts) | That `entity.schema.json` is up to date, and agrees with the checker | Validates definitions with [Ajv](https://ajv.js.org), the example entities and random ones included |
| [`rules.test.ts`](src/entities/__tests__/rules.test.ts) | `brokenRules` and `describeRules` | Unit tests |
| [`references.test.ts`](src/entities/__tests__/references.test.ts) | What entities refer to, what included records and titles are called, what `search` looks in, and what a deletion does | Unit tests |
| [`load-entities.test.ts`](src/__tests__/load-entities.test.ts) | JSON files and folders in `entities`, and the messages for files that can't be read | Writes files to a temporary folder |
| [`load.test.ts`](src/cli/__tests__/load.test.ts) | That the CLI reads paths from the config file's folder, and how it reports definitions with mistakes | Loads configs from a temporary folder |
| [`migrate.test.ts`](src/cli/__tests__/migrate.test.ts) | What `adminx migrate` prints and asks, and its exit codes | Runs the command with a fake pool |
| [`mcp.test.ts`](src/cli/__tests__/mcp.test.ts) | That `adminx mcp` sees changes to the project, keeps standard output for the protocol, and ends with its client | Starts the CLI from source, in a temporary folder |
| [`server.test.ts`](src/builder/__tests__/server.test.ts) | The builder's tools, previews, approval and refusals | Connects the SDK's client in memory, once for each protocol version, with a client that accepts, declines, cancels or can't ask |
| [`json.test.ts`](src/builder/__tests__/json.test.ts) | How the builder formats definitions, and finds the JSON Schema | Unit tests, and random values with fast-check |
| [`query.test.ts`](src/http/__tests__/query.test.ts) | `parseQuery` | Unit tests |
| [`mcp.test.ts`](src/mcp/__tests__/mcp.test.ts) | The MCP endpoint, its tools, its host checks, and an app that parses JSON first | Connects the SDK's client over HTTP, once for each protocol version |
| [`document.test.ts`](src/openapi/__tests__/document.test.ts) | The documented filter and aggregate parameters, and the operationIds | Generates the OpenAPI document and inspects it |
| [`docs-ui.test.ts`](src/openapi/__tests__/docs-ui.test.ts) | The redirect to the docs page, which never leaves the site | Sends raw request targets to an app |
| [`markdown.test.ts`](src/openapi/__tests__/markdown.test.ts) | Text escaped for a markdown table | Calls `tableCell` |
| [`llms-txt.test.ts`](src/openapi/__tests__/llms-txt.test.ts) | `/llms.txt`, including under a mount path | Fetches it from an app, and generates it for a test entity |
| [`reference.test.ts`](src/openapi/__tests__/reference.test.ts) | The Markdown reference that `adminx generate docs` writes | Generates it for the example entities |

[`fixtures.ts`](src/__tests__/fixtures.ts) defines `ProductEntity`, which uses most column types and options, `EveryTypeEntity`, which has a column of every type, `SignupEntity`, which has a field for every rule, `CodeEntity` and `CounterEntity`, whose primary keys are text and an integer, and `PersonEntity`, which refers to itself and to `CodeEntity`, and has a name of two fields. [`example-entities.ts`](src/__tests__/example-entities.ts) holds copies of the playground's four TypeScript entities, as `exampleEntities`: keep them in step. Use either in new tests, and add tests when you change SQL, schemas or MCP tools.

`sql-safety.test.ts` accepts only the words, symbols and string literals that `crud-service.ts` writes today. When you add SQL there, such as a new keyword or function, the suite fails until you add it to the lists at the top of the test file. Add only text that the code writes itself, never anything from a request.

The integration tests in [`src/__tests__/integration/`](src/__tests__/integration/) run against a real Postgres. Start one with `pnpm db:up`, and run `pnpm test:integration` from the repository root; CI does too. Each file gets a schema of its own from [`harness.ts`](src/__tests__/integration/harness.ts), which is dropped afterwards.

| File | Covers |
| --- | --- |
| [`api.integration.test.ts`](src/__tests__/integration/api.integration.test.ts) | Tables and indexes, every column type, errors, filters and unknown keys |
| [`json-entities.integration.test.ts`](src/__tests__/integration/json-entities.integration.test.ts) | An entity from a JSON file, its rules, and rows that a new rule would refuse |
| [`related-records.integration.test.ts`](src/__tests__/integration/related-records.integration.test.ts) | `include`, and sorting and searching by the names of related records, over the API: every kind of id, tables that refer to themselves, pages, groups, and what's refused or deleted along |
| [`defaults.integration.test.ts`](src/__tests__/integration/defaults.integration.test.ts) | Default values of every type: the same from the API, an import and the table itself, and in migrations and `adminx pull` |
| [`references.integration.test.ts`](src/__tests__/integration/references.integration.test.ts) | Foreign keys: tables that refer to each other in any order, rows that keep one from being made, references that change, and tables that can't be referred to |
| [`csv.integration.test.ts`](src/__tests__/integration/csv.integration.test.ts) | Exports and imports over the API: every column type there and back, batches, sorts, updates, sequences, and files that are refused |
| [`pull.integration.test.ts`](src/__tests__/integration/pull.integration.test.ts) | `adminx pull` on tables that other tools made, and the API that its definitions give |
| [`migrate.integration.test.ts`](src/__tests__/integration/migrate.integration.test.ts) | Each kind of change `adminx migrate` makes to a table with rows, what it refuses, and tables that AdminX didn't make |
| [`migrate-command.integration.test.ts`](src/__tests__/integration/migrate-command.integration.test.ts) | The command itself, as a deployment runs it |
| [`migrate-any.integration.test.ts`](src/__tests__/integration/migrate-any.integration.test.ts) | Random pairs of definitions, rows and options, made with fast-check: a migration that can be made works, keeps every row, and leaves a table that matches and that the API can use. Set `MIGRATE_RUNS` to try more than 200. |

The commands without unit tests, such as `start` and `generate`, are covered by the [smoke test](#build-and-publish), which CI runs against a packed tarball and a real database.

## Build and publish

`pnpm build` runs three steps:

1. **rimraf** deletes `dist/`.
2. **tsup**, configured in [`tsup.config.ts`](tsup.config.ts), bundles `src/` for Node.js 22, twice:
   - As ES modules: `index.js`, `entities.js` and `cli.js`, with code splitting, so the CLI and a config it loads share the same modules.
   - As CommonJS: `index.cjs` and `entities.cjs`, for apps that `require()` AdminX.

   Both get type declarations, and `__ADMINX_VERSION__` becomes the version in `package.json`. Dependencies stay external and load from `node_modules`.
3. **[`copy-assets.mjs`](scripts/copy-assets.mjs)** adds a shebang to `dist/cli.js` and makes it executable. It adds `/// <reference types="node" />` to `index.d.ts` and `index.d.cts`, whose types use Node.js's `http` types, so they load in projects that don't list `node` in their tsconfig's `types`; `entities.d.ts` stays free of Node.js types. It copies Swagger UI's files, with their license and notice, from `swagger-ui-dist` into `dist/docs-ui/`, and the admin panel's build from `packages/admin-ui/dist/` into `dist/admin/`. It fails if the panel isn't built. `swagger-ui-dist` is a dev dependency that's copied rather than depended on, so installing adminxjs doesn't run its telemetry postinstall script.

At runtime, [`assets.ts`](src/assets.ts) looks for `docs-ui/` and `admin/` next to the running module, which is `dist/` in the package. Running from source, they aren't next to `src/`, so it falls back to `swagger-ui-dist` in `node_modules` and to `packages/admin-ui/dist/`.

The root `pnpm build` builds every package in dependency order. This package lists `@adminx/admin-ui` as a dev dependency, so the panel is built first.

[`package.json`](package.json) exports `adminxjs`, as ES modules and CommonJS with types, `adminxjs/entities`, the definition helpers and column rules, which the admin panel imports in the browser, and `adminxjs/entity.schema.json`, the JSON Schema of a definition. It publishes `dist/` and that file. Express 4.18 or 5 is a peer dependency, and Node.js 22 or later is required.

To pack it, run `pnpm pack:adminx` from the root. [`prepack.mjs`](scripts/prepack.mjs) runs first. It refuses to pack an incomplete build, copies the repository's `LICENSE` into the package, and writes the package's `README.md`, the one npm shows, from the repository's README: it drops the parts between `<!-- not-on-npm -->` and `<!-- /not-on-npm -->`, and points relative links at GitHub. Both files are generated, and git ignores them.

To check a tarball the way a user would, run [`scripts/smoke-test.mjs`](../../scripts/smoke-test.mjs) from the repository root, with a database it may create `products`, `customers` and `suppliers` tables in:

```sh
DATABASE_URL=postgres://adminx:adminx@localhost:5433/adminx node scripts/smoke-test.mjs dist/adminxjs-0.2.0.tgz
```

It installs the tarball into an empty project with npm, runs `init`, `check`, `migrate` and the `generate` commands, starts the server, and calls each part. CI runs it on Node.js 22 and 24, against a Postgres service.

A release publishes the same tarball. When a GitHub release tagged `v<version>` is published, [the release workflow](../../.github/workflows/release.yml) checks the tag against `version` in `package.json`, runs `pnpm check` and the smoke test, and publishes to npm with provenance. [Releases](../../CONTRIBUTING.md#releases) lists the steps.

## Running in production

Apps run AdminX in one of two ways: mounted in their own Express app with `adminx()`, or on its own with `adminx start` or `startServer()`. Either way, it creates missing tables when it starts serving.

- Set `NODE_ENV=production`, or `exposeErrors: false`, so that 500 responses don't include the database's messages.
- The standalone server listens on `localhost` by default. In a container, or to accept connections from other machines, set `HOST=0.0.0.0` or pass `--host`.
- Behind a proxy on another host, set `server.trustProxy`, such as the number of proxy hops, so that the rate limiter sees each client's address ([behind a reverse proxy](../../docs/configuration.md#behind-a-reverse-proxy)). Don't set it to `true`: clients could then send any `X-Forwarded-For` value and get a fresh rate limit on every request.
- There's no authentication yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach AdminX can read and change every record. In an app, put the app's own authentication in front of it, as in `app.use("/backoffice", requireAdmin, adminx(config))`. Turn MCP off with `mcp: false` unless you need it.
- When a definition changed, run `adminx migrate --yes` before the new version starts ([In a deployment](../../docs/migrations.md#in-a-deployment)).
- To manage the schema with another migration tool, set `syncTables: false`, and let `adminx migrate --out` write the SQL ([With another migration tool](../../docs/migrations.md#with-another-migration-tool)).

## Extending the library

### Add or change an entity

No library code is involved. In the playground, add a JSON file to [`playground/entities/`](../../playground/entities/), or a TypeScript file whose entity you add to `entities` in [`adminx.config.ts`](../../playground/adminx.config.ts); an app does the same in its own config. Follow [Add an entity](../../AGENTS.md#add-an-entity), or run `/add-entity` in Claude Code. When you change an entity whose table exists, run `pnpm db:migrate` too ([Migrations](../../docs/migrations.md)).

### Add a column type

1. In [`entities/types.ts`](src/entities/types.ts), add it to `IDbColumnType`, and give it an input type in `IEntityInputFieldType`.
2. Give it its inputs, the default first, in `COLUMN_INPUT_TYPES` in [`entities/resolve.ts`](src/entities/resolve.ts), the kind of value it takes in `COLUMN_TAKES` in [`entities/check.ts`](src/entities/check.ts), and a Postgres type in `POSTGRES_TYPES` in [`core/table-definition.ts`](src/core/table-definition.ts). TypeScript reports a missing entry in any of them. Then mention it in the description of `dbConfig.type` in [`entities/schema.ts`](src/entities/schema.ts), and update `entity.schema.json` with `pnpm test -u`.
3. In [`core/crud-schema.ts`](src/core/crud-schema.ts), handle it in `valueSchema` for bodies and in `queryValueSchema` for query-string filters. If it has a format, describe it in `FORMAT_HINTS`.
4. In [`entities/columns.ts`](src/entities/columns.ts), decide whether it can be searched and sorted, and which filter operators it takes in `filterOperators`. In [`entities/utils.ts`](src/entities/utils.ts), decide whether aggregates can sum it or group it by date (`aggregateColumns` and `dateColumns`).
5. Give it an example value in `exampleValue` in [`openapi/reference.ts`](src/openapi/reference.ts).
6. Give it an input in the admin panel ([its guide](../admin-ui/README.md)).
7. In [`migrate/column-types.ts`](src/migrate/column-types.ts), add the name that Postgres reports for it to `TYPE_NAMES`, and decide in `conversion` which types can become it, and what it can become.
8. Test the DDL, the schemas and the conversions, and add it to [Column types](../../docs/entities.md#column-types).

### Add an entity or field option

1. Add it to [`entities/types.ts`](src/entities/types.ts), with a comment that editors show, and to the schema in [`entities/schema.ts`](src/entities/schema.ts), with a description that says what it does and gives an example. A test checks that the two agree.
2. If some values can't work, such as an option that doesn't suit every column type, refuse them in [`entities/check.ts`](src/entities/check.ts), with a message that says what to write instead.
3. If other tools have another name for it, add that name to the lists in [`entities/shape.ts`](src/entities/shape.ts), so the checker can point to yours.
4. A rule on values goes in [`entities/rules.ts`](src/entities/rules.ts): add it to `RULES`, `brokenRules` and `describeRules`, and to `ruleKeywords` in [`core/crud-schema.ts`](src/core/crud-schema.ts). The API, the MCP tools and the admin panel's forms then all apply it.
5. Run `pnpm test -u` to update [`entity.schema.json`](entity.schema.json), which is generated, and document the option in [docs/entities.md](../../docs/entities.md).

### Add a route

There's no global router or registry. Routes are mounted for each handler in `createHandler`, and documented each time `generateOpenApiDocument` runs. Follow [`health.ts`](src/http/health.ts), which exports a handler and a function that documents it. This route counts a table's rows, as in `GET /count?table=users`:

```ts
import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { Router } from "express";
import { z } from "zod";

import type { CrudService } from "@/core/crud-service";
import type { IEntity } from "@/entities";
import { asyncHandler, handleServiceResponse, validateRequest } from "@/http/http-handler";
import { createApiResponse } from "@/openapi/responses";

// Only the served table names get through, so request text never reaches the SQL.
const countQuery = (entities: IEntity[]) =>
  z.object({ table: z.enum(entities.map((entity) => entity.dbConfig.tableName) as [string, ...string[]]) }).strict();

export const registerCountPath = (registry: OpenAPIRegistry, path: string, entities: IEntity[]): void => {
  registry.registerPath({
    method: "get",
    path,
    operationId: "count",
    tags: ["Count"],
    request: { query: countQuery(entities) },
    responses: createApiResponse(z.number(), "How many rows the table holds"),
  });
};

export const createCountRouter = (entities: IEntity[], crudService: CrudService): Router => {
  const router = Router();
  router.get(
    "/",
    validateRequest({ query: countQuery(entities) }),
    asyncHandler(async (_req, res) => {
      const { table } = res.locals.validated.query; // never req.query
      const entity = entities.find((candidate) => candidate.dbConfig.tableName === table)!;
      handleServiceResponse(await crudService.count(entity), res);
    }),
  );
  return router;
};
```

1. Validate every part of the request you read with `validateRequest`, and read it from `res.locals.validated`.
2. Mount it in `createHandler` in [`adminx.ts`](src/adminx.ts), before the final error handler: `router.use("/count", waitUntilReady, createCountRouter(entities, crudService))`. `waitUntilReady` belongs in front of every route that reads tables. A route that takes a body needs a body parser too, such as `express.json({ limit: options.bodyLimit })`.
3. To make its path configurable, or let apps turn it off, add an option to `AdminxConfig` and resolve it into `paths` in `resolveConfig`, which then checks it for clashes. If the admin panel links to it, add it to `ServedPaths` and `config.json` in [`admin-ui.ts`](src/http/admin-ui.ts).
4. Call `registerCountPath` in `generateOpenApiDocument`, so that it appears in the docs.
5. Add a test to [`adminx.test.ts`](src/__tests__/adminx.test.ts), and document the route in [docs/api.md](../../docs/api.md).

Hooks and custom endpoints for entities are planned ([#14](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/14)).

### Add an MCP tool

1. In [`mcp/server.ts`](src/mcp/server.ts), write a `Registration`, a function that calls `server.registerTool(name, { title, description, inputSchema: toolSchema(schema), annotations }, handler)`.
2. Add it to `registrations` in `createMcpServerFactory`, or, for a tool per entity, to the list `entityTools` returns. A tool per entity also needs its action in `ENTITY_ACTIONS`, so that `describe_entities` and `/llms.txt` list it, and a REST operation with the same `operationId`: the OpenAPI document test checks that each entity's tools and operations match.
3. Return `success(data)` or `failure(message)`, or `respond(serviceResponse, toResult)` for a `CrudService` result, so that errors reach the model as tool errors it can act on.
4. Test it in [`mcp.test.ts`](src/mcp/__tests__/mcp.test.ts), and document it in [docs/mcp.md](../../docs/mcp.md).

### Change limits

| Limit | Where |
| --- | --- |
| REST page sizes (25 by default, 100 at most) | `LIST_PAGE_SIZE` in `core/crud-schema.ts`, which `openapi/llms-txt.ts` and `openapi/reference.ts` use too. The admin panel's page size menu is `PAGE_SIZES` in `packages/admin-ui/src/components/admin/datas/data-table.tsx`. |
| Sort keys (5) | `MAX_SORT_KEYS` in `core/crud-schema.ts`, for lists, aggregates and MCP, and `MAX_SORT_COLUMNS` in `packages/admin-ui/src/lib/records.ts` |
| Values in an `in` or `has` filter (100) | `MAX_FILTER_VALUES` in `core/crud-schema.ts` |
| Search text (200 characters) | `MAX_SEARCH_LENGTH` in `core/crud-schema.ts` |
| Aggregate groups (100 by default, 1000 at most) | `AGGREGATE_LIMIT` in `core/aggregate-schema.ts` |
| Grouped columns (3) and columns per function (10) | `MAX_GROUP_KEYS` and `MAX_FUNCTION_COLUMNS` in `core/aggregate-schema.ts` |
| MCP list rows (50 by default, 200 at most) | `DEFAULT_LIMIT` and `MAX_LIMIT` in `mcp/server.ts` |
| Request bodies (100 kB) | The `api.bodyLimit` option, for REST and MCP |
| Imported files (10 MB) | The `api.importLimit` option |
| Rows in a batch of an export (2,000) | `EXPORT_BATCH` in `core/crud-service.ts` |
| Problems that an import lists (100) | `MAX_PROBLEMS` in `core/import-csv.ts`, and in `packages/admin-ui/src/components/import-dialog.tsx` |
| Which columns can be searched and sorted | `isSearchable` and `isSortable` in [`entities/columns.ts`](src/entities/columns.ts), shared with the admin panel |
| How deep `include` goes (one level) | `withRecords` in `core/crud-service.ts`, and `generateReadSchema` in `core/crud-schema.ts` for the docs |

## Conventions

- **SQL:** follow [Keeping SQL safe](#keeping-sql-safe) in every query you write.
- **No global state:** pass what code needs, such as the database, the logger, the entities and the paths, as arguments, as `createHandler` does, so that several handlers can run in one process.
- **Public API:** what [`src/index.ts`](src/index.ts) and [`src/entities/index.ts`](src/entities/index.ts) export is what users import. A change there is a change users notice, so keep internal helpers out of them.
- **Browser-safe entities:** `adminxjs/entities` runs in the admin panel, in the browser. Keep Node.js, Express and Postgres out of what `src/entities/index.ts` exports.
- **Style:** Biome formats and lints `src/` and `scripts/`, with two spaces and 120 columns. The pre-commit hook fixes staged files, and `pnpm lint:fix` fixes the rest.
- **Imports:** use `@/…`, which maps to `src/`. tsup, Vitest and the CLI's jiti all resolve it.
- **Types:** TypeScript runs in strict mode. In new code, prefer real types to `any`.
- **Docs:** update [`docs/`](../../docs/) when behavior changes, and add a line under Unreleased in the [CHANGELOG](../../CHANGELOG.md) for anything users will notice.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `Could not prepare the database tables on localhost:5433/adminx: …`, or 503s that say the database isn't available | Start the database with `pnpm db:up`, and check `DATABASE_URL` in `playground/.env`. The Compose database listens on 5433. A Postgres installed another way usually listens on 5432. |
| `AdminX needs a Postgres database. Set DATABASE_URL…` | Copy `playground/.env.example` to `playground/.env`. In an app, set `DATABASE_URL` or pass `database` to `adminx()`. |
| `No adminx.config.ts in …` | Run the CLI in the folder that holds the config, pass `--config <file>`, or create one with `adminx init`. |
| `… problems in the entity definitions: …` at startup | Fix what each line says, and run `adminx check` to check again without a database. [Checks](../../docs/entities.md#checks) explains what's refused. |
| ``Table "…" doesn't match its definition. `npx adminx migrate` would …`` | The definition changed after its table was created. Run `pnpm db:migrate`, or `npx adminx migrate` in an app ([Migrations](../../docs/migrations.md)). |
| `AdminX: the … and … paths are both "…"`, or `… must start with "/"` | Give each part its own path, starting with `/`. |
| `EADDRINUSE` | Something else uses the port. Stop it, pass `--port`, or change `PORT` in `.env`. |
| `/admin` on port 8080 says the admin panel hasn't been built | Build it with `pnpm --filter @adminx/admin-ui build`, or use the dev server at http://localhost:3000/admin, which `pnpm dev` starts. |
| An MCP client gets 403 | It reaches AdminX under a host name that isn't in `mcp.allowedHosts`. Add the name there, or to `MCP_ALLOWED_HOSTS`. |
| 429 responses while developing | Raise `server.rateLimit.limit` in the config, or turn the limiter off with `rateLimit: false`. |
| A list request fails with `Unrecognized key(s) in object` | A query parameter isn't a column or a list parameter. Check its spelling against the column names. |
