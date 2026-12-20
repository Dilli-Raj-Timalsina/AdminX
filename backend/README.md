# @adminx/backend

The AdminX API: an Express 4 app that reads the entity definitions in [`entities/`](../entities/) and, for each one, creates a Postgres table, serves validated REST routes, publishes an OpenAPI document with Swagger UI, and exposes tools for AI agents over MCP. There's no per-entity code here. Everything is generated from the definitions when the server starts.

This guide explains how the backend works and how to change it. To call the generated API, read the [API guide](../docs/api.md). For the definition format, read the [entity reference](../docs/entities.md).

- [Run it](#run-it)
- [Source layout](#source-layout)
- [Startup](#startup)
- [Middleware and routes](#middleware-and-routes)
- [From a definition to an endpoint](#from-a-definition-to-an-endpoint)
- [Validation schemas](#validation-schemas)
- [The CRUD service](#the-crud-service)
- [Responses and errors](#responses-and-errors)
- [API docs](#api-docs)
- [MCP server](#mcp-server)
- [Configuration](#configuration)
- [Logging](#logging)
- [Testing](#testing)
- [Running in production](#running-in-production)
- [Extending the backend](#extending-the-backend)
- [Conventions](#conventions)
- [Troubleshooting](#troubleshooting)

## Run it

You need Node.js 24 (22 also works), pnpm and Postgres 13 or later. The repository's Docker Compose file runs Postgres 17 for you. From the repository root:

```sh
pnpm install
cp backend/.env.example backend/.env   # once; the defaults match docker-compose.yml
pnpm db:up                             # Postgres 17 on localhost:5433
pnpm dev:backend                       # the API on http://localhost:8080
```

When the server is ready, it logs `Database tables ready: …` and the addresses of the API, its docs and the MCP endpoint. Try it:

```sh
curl -s localhost:8080/health-check
curl -s 'localhost:8080/api/users?pageSize=2&sort=name'
```

Run these scripts from `backend/`, or from the root with `pnpm --filter @adminx/backend <script>`:

| Command | Does |
| --- | --- |
| `pnpm dev` | Run `src/index.ts` with tsx, restart it when a source file or an entity definition changes, and prettify the logs with pino-pretty |
| `pnpm build` | Bundle the app into `dist/` with tsup |
| `pnpm start` | Run the bundle (`node dist/index.js`) |
| `pnpm test` / `pnpm test:watch` | Run the Vitest suite once, or again on every change |
| `pnpm lint` / `pnpm lint:fix` | Check, or fix, formatting and lint with Biome |
| `pnpm format` | Format with Biome |
| `pnpm typecheck` | Type-check with TypeScript |
| `pnpm clean` | Delete `dist/` and `coverage/` |

## Source layout

```text
src/
  index.ts                            startup and shutdown
  server.ts                           the Express app: middleware, routers and error handlers
  api/
    crud/
      crud-model.ts                   groups an entity's Zod schemas, and validates the :id param
      crud-service.ts                 the SQL for listing, counting, reading, creating, updating and deleting
      helpers/
        entity-utils.ts               primary key and field helpers, and the checks run at boot
        generate-table-defination.ts  CREATE TABLE and CREATE INDEX statements
        sync-entity-tables.ts         runs those statements at startup
        generate-crud-schema.ts       Zod schemas for bodies, list queries, rows and MCP input
        generate-aggregate-schema.ts  Zod schemas for the aggregate query and MCP input
        generate-crud-routes.ts       the Express router for one entity
        generate-crud-paths.ts        the OpenAPI paths for one entity
    mcp/
      mcp-router.ts                   the /mcp route: host and origin checks, then the MCP handler
      mcp-server.ts                   describe_entities and the six tools for each entity
      tool-schema.ts                  turns a Zod schema into an MCP tool schema
    health-check/
      health-check-router.ts          GET /health-check, which also checks the database
  api-docs/
    open-api-document-generator.ts    builds the OpenAPI document
    open-api-response-builders.ts     wraps a schema in the response envelope, for the docs
    open-api-router.ts                serves Swagger UI and swagger.json at /api-docs
    llms-txt.ts                       builds and serves /llms.txt
  common/
    middleware/                       the request logger, the rate limiter, the JSON 404 and the error handler
    models/service-response.ts        the response envelope and the field error types
    utils/
      envConfig.ts                    reads and checks the environment variables
      db.ts                           the pg connection pool
      sql.ts                          quoteIdent and escapeLike
      http-handler.ts                 validateRequest, handleServiceResponse and asyncHandler
      logger.ts                       the pino logger
      common-validations.ts           shared Zod validators
```

Tests live in `__tests__/` folders next to the code they cover. Around `src/` are the Biome, TypeScript and Vitest configs (`biome.json`, `tsconfig.json`, `vite.config.mts`), the environment template `.env.example`, and launch configurations in `.vscode/` for when you open `backend/` on its own in VS Code. Some file names spell "definition" as "defination"; [#18](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/18) renames them.

## Startup

[`src/index.ts`](src/index.ts) is the entry point. Importing [`src/server.ts`](src/server.ts) builds the whole app before anything listens:

1. **Read the environment.** [`envConfig.ts`](src/common/utils/envConfig.ts) loads `.env` from the working directory with dotenv and checks every variable with envalid. If one is missing or invalid, the process lists the problems and exits.
2. **Load the definitions.** `entityList` from `@adminx/entities` holds the registered entities. Each has been through `resolveEntity`, which turns `dbConfig.timestamps: true` into `created_at` and `updated_at` fields, so the backend never handles that option itself.
3. **Check them.** `assertValidEntities` in [`entity-utils.ts`](src/api/crud/helpers/entity-utils.ts) throws if any of these is true:
   - A table or column name isn't a plain identifier of at most 63 characters.
   - Two entities use the same table, or two fields the same column.
   - An entity has no `id` field.
   - A field sets `autoTimestamp` but its column isn't a date or time.
   - A `multi-select` field doesn't have a `jsonb` column and `selectOptions`.
4. **Build the app.** `server.ts` adds the middleware and one router per entity. Importing the docs router builds the OpenAPI document, and importing the MCP router builds every tool's schema. Both happen once, at startup.
5. **Prepare the tables.** [`syncEntityTables`](src/api/crud/helpers/sync-entity-tables.ts) runs each entity's `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements. Then it compares the table's columns with the definition, and logs a warning that names any column the table lacks. Existing tables are never altered ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)). If Postgres can't be reached, the process logs where it tried to connect and exits.
6. **Listen** on `PORT`, and log the addresses.

On SIGINT or SIGTERM, the server shuts down:

1. It ends open MCP streams.
2. It stops accepting connections and waits for open requests to finish.
3. It closes the database pool and exits.

If shutdown takes longer than 10 seconds, the process exits with status 1.

## Middleware and routes

[`server.ts`](src/server.ts) sets these up in order:

| Order | What | Details |
| --- | --- | --- |
| 1 | Request logger | Logs each request when its response finishes, and sets an `X-Request-Id` header. See [Logging](#logging). |
| 2 | CORS | Allows the origins in `CORS_ORIGIN`: `*`, or a comma-separated list. |
| 3 | Helmet | Sets standard security headers. |
| 4 | Rate limiter | Allows `COMMON_RATE_LIMIT_MAX_REQUESTS` requests per IP address in each `COMMON_RATE_LIMIT_WINDOW_MS`, then answers 429. `X-Forwarded-For` is trusted only from a proxy on the same machine (`trust proxy` is `loopback`). |
| 5 | `/mcp` | Only when `MCP_ENABLED` is true. It comes before the body parsers because the MCP handler reads request bodies itself. |
| 6 | Body parsers | `express.json()` and `express.urlencoded()`, with Express's 100 kB limit. |
| 7 | `/api/<table>` | One generated router per entity. |
| 8 | `/health-check` | `{ database: "up" }`, or a 503 with `{ database: "down" }` when `SELECT 1` fails. |
| 9 | `/api-docs` | Swagger UI, and the document itself at `/api-docs/swagger.json`. |
| 10 | `/llms.txt` | A markdown summary of the API for language models. |
| 11 | Error handlers | A JSON 404 for unknown routes, then a handler that turns uncaught errors into JSON. |

Each entity's router, from [`generate-crud-routes.ts`](src/api/crud/helpers/generate-crud-routes.ts), has six routes:

| Route | Validates | Calls |
| --- | --- | --- |
| `GET /api/<table>` | the query string, with `ListQuerySchema` | `crudService.findPage` |
| `GET /api/<table>/aggregate` | the query string, with `AggregateQuerySchema`. It's registered before `/:id`, which would otherwise take `aggregate` for an id | `crudService.aggregate` |
| `GET /api/<table>/:id` | `:id`, with `IdParamsSchema` | `crudService.findById` |
| `POST /api/<table>` | the body, with `CreateEntitySchema` | `crudService.create` |
| `PATCH /api/<table>/:id` | `:id`, and the body with `UpdateEntitySchema` | `crudService.update` |
| `DELETE /api/<table>/:id` | `:id` | `crudService.delete` |

`validateRequest` parses each part of the request and stores the results in `res.locals.validated`. Handlers read only from there, never from `req.body`, `req.query` or `req.params`. Each handler is wrapped in `asyncHandler`, which passes a rejected promise to the error handler; Express 4 would otherwise leave the request hanging.

## From a definition to an endpoint

```mermaid
flowchart LR
  def["IEntity<br/>entities/"] --> resolve["resolveEntity"]
  resolve --> check["assertValidEntities"]
  resolve --> ddl["generateTableDefinition"]
  ddl --> sync["syncEntityTables"]
  sync --> pg[(Postgres)]
  resolve --> schemas["generate-crud-schema.ts<br/>Zod schemas"]
  schemas --> models["generateCrudModels"]
  models --> routes["generateCrudRoutes<br/>/api/&lt;table&gt;"]
  models --> paths["generateCrudPaths<br/>OpenAPI paths"]
  schemas --> tools["entityTools<br/>MCP tools"]
  routes --> service["CrudService"]
  tools --> service
  service --> pg
```

Everything starts from the definition. The REST routes, the OpenAPI document and the MCP tools all use the same Zod schemas, and both the routes and the tools call the same `CrudService`. So a rule added to a definition applies to every surface, and the docs describe exactly what's validated.

## Validation schemas

[`generate-crud-schema.ts`](src/api/crud/helpers/generate-crud-schema.ts) builds the Zod schemas from an entity's fields, and [`crud-model.ts`](src/api/crud/crud-model.ts) groups the ones the REST API uses:

| Schema | Used for |
| --- | --- |
| `CreateEntitySchema` | `POST` bodies |
| `UpdateEntitySchema` | `PATCH` bodies |
| `ListQuerySchema` | the list endpoint's query string |
| `ListQueryDocsSchema` | the same query string in the API docs, with a parameter for each column and operator. It never parses requests |
| `IdParamsSchema` | the `:id` param, checked against the primary key's type (a uuid, or a whole number) |
| `EntitySchema` | a row, in the API docs |
| `EntityPageSchema` | the list response, `{ rows, total, page, pageSize }`, in the API docs |

The last two document responses. Nothing checks responses against them.

The MCP tools use the same builders, plus `generateIdSchema` for the id as a JSON value, and `generateWhereSchema` for filters as typed JSON values, with the same operators.

### How a field becomes a Zod type

`valueSchema` picks the type from the column:

| `dbConfig.type` | Accepts |
| --- | --- |
| `char`, `varchar`, `text` | a string of at most 1 character, at most 255, or any length |
| `smallint`, `integer` | a whole number within the column's range |
| `float` | a number |
| `boolean` | `true` or `false` |
| `date`, `timestamp`, `timestamptz` | a string that `Date.parse` understands |
| `uuid` | a UUID |
| `jsonb` | any JSON value |

Two input types narrow it: a `select` on a text column takes one of its `selectOptions` values, and a `multi-select` takes an array of them, keeping each value once.

`inputSchema` adds the field's own rules. When a value is parsed, they apply in this order:

1. A `nullable` field accepts `null`, or no value at all, and skips the steps below.
2. `saveOptions.trim` trims a string.
3. The value is checked against its type. A `required` string can't be empty, and a `required` multi-select needs at least one option.
4. `saveOptions.validate` runs on the checked value. If it returns `{ error }`, or throws, parsing fails with that message.
5. `saveOptions.transform` changes the value.
6. A `jsonb` value becomes JSON text, because node-postgres would send a JavaScript array as a Postgres array literal.

`describeField` writes each field's description from its label, its help text, whether the server sets it, and its format. The OpenAPI document and the MCP tool schemas both show it.

### Create, update and list

- **Create** takes every column except those the database sets (`autoTimestamp`). A generated primary key (uuid, integer or smallint) is optional, and every other column is required unless it's `nullable`. Keys that aren't columns are dropped.
- **Update** takes any of the create fields except the primary key, and at least one of them. The MCP tool parses it strictly, so an unknown key is an error rather than dropped.
- **List** takes these query parameters. Any other parameter is a 400, so a typo can't silently match every row.
  - **Column filters:** a bare value matches exactly, and operators in brackets, such as `price[gte]=10`, compare in other ways ([the operators](../docs/api.md#filters)). Express's query parser turns brackets into an object, and `filterSchema` reads a bare value as the column's default operator (`eq`, or `has` for a multi-select), so the handler always gets `{ price: { gte: 10 } }`. Values arrive as text and are parsed by column type: `true` or `false`, a whole number, a number, a UUID, or a date. `in` and `has` split them at commas. `filterOperators` in [`entities/columns.ts`](../entities/columns.ts) decides which operators a column takes, and any other operator is a 400 that lists them. A column named like a list parameter can't be filtered.
  - **`page`:** starts at 1.
  - **`pageSize`:** 25 by default, 100 at most.
  - **`sort`:** column names separated by commas, at most five, each prefixed with `-` to sort descending. Any column but `jsonb` can be sorted.
  - **`search`:** text of at most 200 characters, matched case-insensitively against the text columns. Entities without text columns don't take it.

The admin panel imports the searchable and sortable rules from [`entities/columns.ts`](../entities/columns.ts), so the API and the panel offer the same sorts and searches. The filter operators are defined there too.

## The CRUD service

[`crud-service.ts`](src/api/crud/crud-service.ts) holds all the SQL. Each method returns a `ServiceResponse`, and database errors become failure responses rather than exceptions.

| Method | SQL | Responds with |
| --- | --- | --- |
| `findAll(entity, query)` | `SELECT * … WHERE … ORDER BY …`, with `LIMIT` and `OFFSET` when `query.limit` is set | the rows |
| `count(entity, query)` | `SELECT COUNT(*) … WHERE …` | the number of matching rows |
| `findPage(entity, query)` | `findAll` and `count`, in parallel | `{ rows, total, page, pageSize }` |
| `aggregate(entity, query)` | `SELECT <groups>, COUNT(*), SUM(…) … WHERE … GROUP BY … ORDER BY … LIMIT`, or one row without groups | `{ groups, hasMore }` |
| `findById(entity, id)` | `SELECT * … WHERE "<primary key>" = $1` | the row, or 404 |
| `create(entity, data)` | `INSERT … RETURNING *`, or `INSERT … DEFAULT VALUES` when no column is given | 201 and the row |
| `update(entity, id, data)` | `UPDATE … SET … RETURNING *`, which also sets every `autoTimestamp: "update"` column to `now()` | the row, or 404 |
| `delete(entity, id)` | `DELETE … RETURNING *` | `null`, or 404 |

- **Filters** become one condition per operator, each value a parameter: `=` for `eq`, `IS DISTINCT FROM` for `ne` (so empty values match), `>`, `>=`, `<` and `<=`, `= ANY($n)` with an array for `in`, an escaped `ILIKE` for `contains`, `@> $n::jsonb` with JSON text for `has`, and `IS NULL` or `IS NOT NULL` for `null`, and for `eq` or `ne` with a `null` value. `filterConditions` skips columns the entity doesn't have and operators a column doesn't take: the schemas refuse them first, so this is a second line of defence.
- **Search** binds one `ILIKE` parameter, shared by every text column. `escapeLike` escapes `%`, `_` and `\` in it, so they match literally.
- **Order** is the sort columns, then the primary key. That keeps pages stable: consecutive pages never overlap or skip rows.
- **Aggregates** group by quoted columns, or by `to_char(date_trunc('<period>', "<column>"), 'YYYY-MM-DD')` for a date period, and select `COUNT(*)` and the requested `SUM`, `AVG`, `MIN` and `MAX`. Periods and functions come from fixed tables in the service, and the result columns get generated aliases (`g0`, `a0`), so the only names from a request in the SQL are column names through `quoteIdent`, after the schema has checked them. Groups are ordered by the sort keys, then the grouped columns, and the query asks for one group more than the limit to set `hasMore`. COUNT, and SUM and AVG of integers, arrive as text from node-postgres and are turned into numbers.
- **Paging:** the REST list asks for `LIMIT pageSize OFFSET (page - 1) * pageSize`. The MCP list tool asks for one row more than its limit, to learn whether another page exists.

### Keeping SQL safe

Request data never becomes part of the SQL text:

- Table and column names come only from definitions, through `quoteIdent()`. It throws on anything but a plain identifier, then double-quotes it.
- Values are always bound parameters (`$1`, `$2` and so on), including `LIMIT`, `OFFSET` and search text.
- Before building a query, `columnEntries` drops every key that isn't one of the entity's columns, even though validation already did. For writes, it also drops the columns the database fills in.
- The tests assert the exact SQL text and parameters of each operation.

Keep these rules in any code you add. [Architecture](../docs/architecture.md#keeping-sql-safe) explains them in more detail.

### Database errors

`toFailure` maps Postgres error codes to statuses:

| Code | Meaning | Status |
| --- | --- | --- |
| `23505` | a unique value already exists | 409 |
| `23503` | a foreign key doesn't match | 409 |
| `22001` | a value is too long | 400 |
| `22003` | a number is out of range | 400 |
| `22007`, `22008` | a date or time is invalid | 400 |
| `22P02` | a value has the wrong format | 400 |
| `23502` | a required value is missing | 400 |
| `23514` | a check constraint failed | 400 |
| anything else | | 500 |

For a 400 or 409, `errorsFor` names the columns at fault in `responseObject.errors` when Postgres reports them. For a unique violation, those are the key's columns, read from the error detail (`Key (sku, warehouse)=(…) already exists.`). For other errors, it's the error's own column. A 500 is logged. In production its message is "Internal server error", and elsewhere it includes the database's message.

## Responses and errors

Every response uses the same envelope, a [`ServiceResponse`](src/common/models/service-response.ts):

```json
{ "success": true, "message": "Records found", "responseObject": { "rows": [], "total": 0, "page": 1, "pageSize": 25 }, "statusCode": 200 }
```

Build one with `ServiceResponse.success(message, data, status = 200)` or `ServiceResponse.failure(message, data, status = 400)`, and send it with `handleServiceResponse(response, res)`, which also sets the HTTP status.

- **Invalid input:** `validateRequest` answers 400 with a message such as `Invalid input: name: Name too short; is_active: Required`, for a new user whose name is "A" and who has no `is_active`. `responseObject.errors` lists the same problems one by one, each as `{ in, path, message }`, where `in` is `params`, `query` or `body`. The [API guide](../docs/api.md#errors) documents the format for clients.
- **Unknown routes:** 404, with a message such as `Route not found: GET /api/nope`.
- **Malformed or oversized JSON:** 400 or 413, from the body parser.
- **Anything else uncaught:** 500. The error is logged, and the message is only the status's reason phrase.

Write messages that say what to fix. People and AI agents read them, and an agent uses them to correct its next call ([AI principles](../docs/ai.md#principles)).

## API docs

[`open-api-document-generator.ts`](src/api-docs/open-api-document-generator.ts) builds an OpenAPI 3.0 document from two registries:

- the health check's registry
- `CrudRegistry`, which [`generateCrudPaths`](src/api/crud/helpers/generate-crud-paths.ts) fills with six paths per entity, tagged with the entity's plural name

The request and response schemas are the Zod schemas above, converted by [zod-to-openapi](https://github.com/asteasolutions/zod-to-openapi), so the docs can't drift from the validation. 400 and 409 responses document `responseObject.errors`.

The list endpoint is the one exception: its query string is documented by `ListQueryDocsSchema`, which lists every filter operator as its own parameter, such as `price` and `price[gte]`. OpenAPI can't describe operators that take lists inside one object parameter (its `deepObject` style), and Swagger UI would fill such a parameter with an example of every operator. Both schemas are built from `filterOperators` and the same value schemas, and a test checks the document's parameters.

[`open-api-router.ts`](src/api-docs/open-api-router.ts) builds the document once, at startup. It serves Swagger UI at `/api-docs`, and the document at `/api-docs/swagger.json`. The document's `info.version` is a fixed `1.0.0`, not the package version.

Each operation's `operationId` is the name of its MCP tool, such as `users_list` or `users_aggregate`, and the health check's is `health_check`. A test checks that they're unique and match the tools.

[`llms-txt.ts`](src/api-docs/llms-txt.ts) serves `/llms.txt`, a markdown summary of the API for language models ([llms.txt](https://llmstxt.org)). It's built once, at startup, from `describeEntity`, the same description of each entity that the MCP tool `describe_entities` returns, so the two can't disagree. Its links are paths on the server, so it never echoes a request's `Host` header.

## MCP server

[`src/api/mcp/`](src/api/mcp/) serves the [MCP server](../docs/mcp.md) at `/mcp`:

- **Transport** ([`mcp-router.ts`](src/api/mcp/mcp-router.ts)): MCP over Streamable HTTP, without sessions, through the SDK's `createMcpHandler` and `toNodeHandler`. It speaks the 2026-07-28 protocol, and serves 2025-era clients through the SDK's stateless fallback. Request bodies are limited to 100 kB, as REST bodies are.
- **Security:** `hostHeaderValidation` and `originValidation` answer only to the hosts in `MCP_ALLOWED_HOSTS`, and refuse other requests with a 403. That stops DNS rebinding: a web page whose own hostname points at 127.0.0.1 can't drive the endpoint. Clients that aren't browsers send no `Origin`, and pass. There's no authentication yet ([#27](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/27)).
- **Tools** ([`mcp-server.ts`](src/api/mcp/mcp-server.ts)): `describe_entities`, plus `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete` for each entity. The tool schemas are built once, at startup. Each request then gets a fresh `McpServer` that registers them. The server reports the backend package's version, and instructions that tell the model to call `describe_entities` first.
- **Schemas** ([`tool-schema.ts`](src/api/mcp/tool-schema.ts)): `toolSchema` adapts a Zod 3 schema to the Standard Schema interface that the SDK takes. The tool listing gets JSON Schema, from zod-to-openapi's OpenAPI 3.1 output, which is JSON Schema 2020-12. Each call is checked by the Zod schema itself, so tool arguments follow the same rules as request bodies. This adapter can go once the backend moves to Zod 4 ([#7](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/7)).
- **Results:** a success returns the data twice, as text and as `structuredContent`. Before that, it goes through a JSON round trip, so values serialize as they do in REST. A failure is a tool result with `isError: true` and the service's message, not a protocol error, so the model reads it and can retry.

The tools differ from REST in three ways:

- Unknown fields are rejected rather than dropped.
- Filters are typed JSON values, in `where`: `{ "price": 10 }`, or operators such as `{ "price": { "gte": 10 } }`. `describe_entities` lists each field's operators.
- Paging uses `limit` (50 by default, 200 at most) and `offset`. Results include `hasMore`, and `nextOffset` when more rows match.

## Configuration

The backend reads `backend/.env`, copied from [`.env.example`](.env.example). [Configuration](../docs/configuration.md#backend) lists every variable.

- [`envConfig.ts`](src/common/utils/envConfig.ts) is the only place that reads `process.env`. Elsewhere, import `env` from `@/common/utils/envConfig`. Its values are checked and typed: `env.PORT` is a number, `env.MCP_ENABLED` a boolean, and `env.isProduction` and `env.isTest` are there too.
- dotenv reads `.env` from the working directory. The package scripts run in `backend/`, so run `node dist/index.js` from there too, or set the variables in the environment.
- Vitest runs with `NODE_ENV=test`, where every variable has a default, so tests need no `.env`.
- To add a variable:
  1. Declare it in `cleanEnv` in `envConfig.ts`.
  2. Add it to `.env.example` with a comment.
  3. Document it in [docs/configuration.md](../docs/configuration.md).

## Logging

[`logger.ts`](src/common/utils/logger.ts) exports a pino logger named `adminx`. It writes JSON lines at level `info`, and is silent in tests. `pnpm dev` pipes its output through pino-pretty.

Pass an error under the `err` key so that its stack is logged: `logger.error({ err }, "What failed")`.

[`request-logger.ts`](src/common/middleware/request-logger.ts) logs every HTTP request with pino-http, one entry when its response finishes, with a message such as `GET /api/users 200 12ms`. The entry holds the method, URL, headers, status code and `responseTime` in milliseconds. The `authorization` and `cookie` request headers and the `set-cookie` response header are replaced with `[Redacted]`.

Each request gets an id, logged as `req.id` and returned in the `X-Request-Id` response header. A request that arrives with an `X-Request-Id` of up to 128 letters, digits, `_`, `-`, `.` or `:`, such as one set by a proxy, keeps that id; any other request gets a new UUID.

## Testing

The tests use [Vitest](https://vitest.dev) and live in `__tests__/` folders next to the code. Run `pnpm test`. They need no database: a test that would reach Postgres replaces the `pg` pool with a mock first.

```ts
const query = vi.fn();
vi.mock("@/common/utils/db", () => ({ pool: { query: (...args: unknown[]) => query(...args) } }));

it("filters by column", async () => {
  query.mockResolvedValue({ rows: [] });
  await crudService.findAll(ProductEntity, { filters: { stock: 3 } });
  expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE "stock" = $1 ORDER BY "id"', [3]);
});
```

| File | Covers | How |
| --- | --- | --- |
| [`crud-service.test.ts`](src/api/crud/__tests__/crud-service.test.ts) | The SQL and parameters for each operation, and error mapping | Calls `crudService` and asserts the exact query |
| [`crud-routes.test.ts`](src/api/crud/__tests__/crud-routes.test.ts) | The REST routes, validation and `responseObject.errors` | Starts `app` on a free port and calls it with `fetch` |
| [`timestamps.test.ts`](src/api/crud/__tests__/timestamps.test.ts) | `dbConfig.timestamps` and `autoTimestamp`, from definition to SQL | Checks the DDL, schemas and queries |
| [`generate-crud-schema.test.ts`](src/api/crud/helpers/__tests__/generate-crud-schema.test.ts) | The schemas for every column type and field option | Parses sample input |
| [`generate-aggregate-schema.test.ts`](src/api/crud/helpers/__tests__/generate-aggregate-schema.test.ts) | The aggregate query string and MCP input, and their messages | Parses sample input |
| [`generate-table-defination.test.ts`](src/api/crud/helpers/__tests__/generate-table-defination.test.ts) | Table and index DDL | Compares the SQL text |
| [`mcp.test.ts`](src/api/mcp/__tests__/mcp.test.ts) | The MCP endpoint, its tools and its host checks | Connects the SDK's client over HTTP, once for each protocol version |
| [`open-api-document.test.ts`](src/api-docs/__tests__/open-api-document.test.ts) | The documented filter and aggregate parameters, and the operationIds | Generates the OpenAPI document and inspects it |
| [`llms-txt.test.ts`](src/api-docs/__tests__/llms-txt.test.ts) | `/llms.txt` | Fetches it from `app`, and generates it for a test entity |
| [`common/utils/__tests__/`](src/common/utils/__tests__/) | `quoteIdent`, `escapeLike` and the date parser | Unit tests |

[`fixtures.ts`](src/api/crud/__tests__/fixtures.ts) defines `ProductEntity`, which uses most column types and options. Use it, or the real entities from `@adminx/entities`, in new tests. Add tests when you change SQL, schemas or MCP tools. Tests against a real Postgres are planned ([#5](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/5)).

## Running in production

`pnpm build` bundles the app with tsup into `dist/`, as CommonJS with source maps, and `pnpm start` runs `dist/index.js`. `@adminx/entities` is TypeScript source, so tsup bundles it into the output (`noExternal` in `package.json`), and the other dependencies load from `node_modules`. Like the development server, the build creates missing tables at startup.

- Set `NODE_ENV=production`, so that unexpected errors don't reveal their details.
- Behind a proxy on another host, change the `trust proxy` setting ([behind a reverse proxy](../docs/configuration.md#behind-a-reverse-proxy)).
- There's no authentication yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach the API can read and change every record, so don't expose it publicly without an authenticating proxy in front. Turn MCP off with `MCP_ENABLED=false` unless you need it.

Production Docker images are planned ([#12](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/12)).

## Extending the backend

### Add or change an entity

No backend code is involved: follow [Add an entity](../AGENTS.md#add-an-entity), or run `/add-entity` in Claude Code. Remember that a changed definition doesn't alter an existing table ([Changing an entity](../docs/entities.md#changing-an-entity)).

### Add a column type

1. In [`entities/types.ts`](../entities/types.ts), add it to `IDbColumnType`, and give it an input type in `IEntityInputFieldType`.
2. In [`generate-table-defination.ts`](src/api/crud/helpers/generate-table-defination.ts), map it to a Postgres type in `POSTGRES_TYPES`. TypeScript reports a missing entry.
3. In [`generate-crud-schema.ts`](src/api/crud/helpers/generate-crud-schema.ts), handle it in `valueSchema` for bodies and in `queryValueSchema` for query-string filters. If it has a format, describe it in `FORMAT_HINTS`.
4. In [`entities/columns.ts`](../entities/columns.ts), decide whether it can be searched and sorted, and which filter operators it takes in `filterOperators`.
5. Give it an input in the admin panel ([Add an input type](../frontend/README.md#add-an-input-type)).
6. Test the DDL and the schemas, and add it to [Column types](../docs/entities.md#column-types).

### Add a route

Follow [`health-check-router.ts`](src/api/health-check/health-check-router.ts). This route counts a table's rows, as in `GET /count?table=users`:

```ts
import { entityList } from "@adminx/entities";
import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { Router } from "express";
import { z } from "zod";

import { createApiResponse } from "@/api-docs/open-api-response-builders";
import { crudService } from "@/api/crud/crud-service";
import { asyncHandler, handleServiceResponse, validateRequest } from "@/common/utils/http-handler";

// Only registered table names get through, so request text never reaches the SQL.
const tables = entityList.map((entity) => entity.dbConfig.tableName) as [string, ...string[]];
const CountQuery = z.object({ table: z.enum(tables) }).strict();

export const countRegistry = new OpenAPIRegistry();
countRegistry.registerPath({
  method: "get",
  path: "/count",
  tags: ["Count"],
  request: { query: CountQuery },
  responses: createApiResponse(z.number(), "How many rows the table holds"),
});

export const countRouter = Router();
countRouter.get(
  "/",
  validateRequest({ query: CountQuery }),
  asyncHandler(async (_req, res) => {
    const { table } = res.locals.validated.query; // never req.query
    const entity = entityList.find((candidate) => candidate.dbConfig.tableName === table)!;
    handleServiceResponse(await crudService.count(entity), res);
  }),
);
```

1. Validate every part of the request you read with `validateRequest`, and read it from `res.locals.validated`.
2. Mount the router in `server.ts` with `app.use("/count", countRouter)`, after the body parsers and before `errorHandler()`.
3. Add its registry to the list in `generateOpenAPIDocument`, so that it appears in the docs.
4. Add a route test, and document the route in [docs/api.md](../docs/api.md).

Hooks and custom endpoints for entities are planned ([#14](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/14)).

### Add an MCP tool

1. In [`mcp-server.ts`](src/api/mcp/mcp-server.ts), write a `Registration`, a function that calls `server.registerTool(name, { title, description, inputSchema: toolSchema(schema), annotations }, handler)`.
2. Add it to `registrations` in `createMcpServerFactory`.
3. Return `success(data)` or `failure(message)`, so that errors reach the model as tool errors it can act on.
4. Test it in [`mcp.test.ts`](src/api/mcp/__tests__/mcp.test.ts), and document it in [docs/mcp.md](../docs/mcp.md).

### Change list limits

| Limit | Where |
| --- | --- |
| REST page sizes (25 by default, 100 at most) | `LIST_PAGE_SIZE` in `generate-crud-schema.ts`. The admin panel's page size menu is `PAGE_SIZES` in `frontend/components/admin/datas/data-table.tsx`. |
| Columns per sort (5) | `MAX_SORT_KEYS` in `generate-crud-schema.ts`, and `MAX_SORT_COLUMNS` in the same admin panel file |
| MCP list rows (50 by default, 200 at most) | `DEFAULT_LIMIT` and `MAX_LIMIT` in `mcp-server.ts` |
| Which columns can be searched and sorted | `isSearchable` and `isSortable` in [`entities/columns.ts`](../entities/columns.ts), shared with the admin panel |

## Conventions

- **SQL:** follow [Keeping SQL safe](#keeping-sql-safe) in every query you write.
- **Style:** Biome formats and lints `src/`, with two spaces and 120 columns. The pre-commit hook fixes staged files, and `pnpm lint:fix` fixes the rest.
- **Imports:** use `@/…`, which maps to `src/`. Import definitions, their types and the shared column rules from `@adminx/entities`.
- **Types:** TypeScript runs in strict mode. In new code, prefer real types to `any`.
- **Docs:** update [`docs/`](../docs/) when behavior changes, and add a line under Unreleased in the [CHANGELOG](../CHANGELOG.md) for anything users will notice.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `Could not prepare database tables on localhost:5433/adminx. Is Postgres running?` | Start the database with `pnpm db:up`, and check the `DB_*` values in `backend/.env`. The Compose database listens on 5433. A Postgres installed another way usually listens on 5432. |
| The process exits listing missing environment variables | Copy `.env.example` to `.env` in `backend/`. |
| `Invalid SQL identifier: "…"` at startup | A table or column name in a definition isn't a plain identifier. Use letters, digits and underscores, start with a letter or underscore, and keep it to 63 characters. |
| `Table "…" already exists without column(s): …` | The definition gained fields after its table was created, and tables aren't migrated. In development, drop the table, or run `pnpm db:reset` to delete all data, then restart. |
| `EADDRINUSE` | Something else uses `PORT`. Stop it, or change `PORT` in `.env`. |
| An MCP client gets 403 | It reaches the backend under a host name that isn't in `MCP_ALLOWED_HOSTS`. Add the name there. |
| 429 responses while developing | Raise `COMMON_RATE_LIMIT_MAX_REQUESTS` in `.env`. |
| A list request fails with `Unrecognized key(s) in object` | A query parameter isn't a column or a list parameter. Check its spelling against the column names. |
