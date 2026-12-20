# Architecture

AdminX is a pnpm workspace with two apps:

- **[`backend/`](../backend/)**: an Express API that turns entity definitions into tables, validation schemas, routes, OpenAPI docs and MCP tools
- **[`frontend/`](../frontend/)**: a Next.js admin panel that renders forms and tables from the same definitions

```mermaid
flowchart LR
  defs["Entity definitions<br/>backend/src/api/crud/entity"] --> startup

  subgraph api["Express API (backend)"]
    startup["Startup:<br/>validate entities,<br/>create tables and indexes"]
    routes["Generated routes<br/>/api/&lt;table&gt;"]
    docs["OpenAPI and Swagger UI<br/>/api-docs"]
    mcp["MCP tools<br/>/mcp"]
  end

  startup --> db[(Postgres)]
  routes --> db
  mcp --> db
  agent((AI agent)) -- MCP --> mcp
  panel["Admin panel (Next.js)<br/>server actions"] -- HTTP --> routes
  browser((Browser)) --> panel
  browser --> docs
```

## Startup

[`backend/src/index.ts`](../backend/src/index.ts) boots the API in three steps:

1. **Check the definitions.** `assertValidEntities` runs when `server.ts` loads. It rejects invalid table or column names, duplicate tables or columns, and entities without an `id` field.
2. **Prepare the tables.** `syncEntityTables` runs `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` for every entity, then compares each table's columns with its definition and warns about missing ones. If Postgres can't be reached, the process exits with a hint to run `pnpm db:up`.
3. **Listen.** On SIGINT or SIGTERM the server ends open MCP streams, stops accepting connections and closes the database pool.

## Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant M as Middleware
  participant V as validateRequest
  participant S as CrudService
  participant P as Postgres
  C->>M: PATCH /api/users/:id
  M->>M: CORS, Helmet, rate limit, JSON body
  M->>V: router for the users entity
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

- **Middleware** ([`server.ts`](../backend/src/server.ts)): CORS from `CORS_ORIGIN`, Helmet, the rate limiter, then JSON and form body parsing. The MCP endpoint is mounted before the body parsers because it reads request bodies itself.
- **Routes** ([`generate-crud-routes.ts`](../backend/src/api/crud/helpers/generate-crud-routes.ts)): one Express router per entity, mounted at `/api/<tableName>`.
- **Validation** ([`http-handler.ts`](../backend/src/common/utils/http-handler.ts)): `validateRequest` parses each part of the request with the entity's Zod schemas and stores the result in `res.locals.validated`. Handlers read only from there, never from `req.body` or `req.query`.
- **Service** ([`crud-service.ts`](../backend/src/api/crud/crud-service.ts)): builds the SQL, runs it on the shared `pg` pool and returns a `ServiceResponse`. Postgres errors become HTTP statuses: unique and foreign key violations are 409, invalid values 400, and anything else 500.
- **Errors** ([`error-handler.ts`](../backend/src/common/middleware/error-handler.ts)): unknown routes get a JSON 404, and uncaught errors become JSON responses that hide details for 5xx statuses.

## MCP endpoint

[`backend/src/api/mcp/`](../backend/src/api/mcp/) serves the [MCP server](mcp.md) at `/mcp`. It builds five tools per entity from the same generators as the routes, and each tool calls `CrudService`:

- Tool arguments are parsed by the entity's Zod schemas, so they follow the same rules as request bodies, except that unknown fields are rejected instead of dropped.
- Tool input schemas are converted to JSON Schema with zod-to-openapi, like the OpenAPI document.
- Host and Origin validation run before the SDK's handler, which serves each request with a fresh server and keeps no sessions.

## Keeping SQL safe

Request data never becomes part of the SQL text:

- Table and column names come only from entity definitions. They pass through `quoteIdent()`, which accepts plain identifiers only and quotes them, and they're checked again at startup.
- Values are always bound parameters (`$1`, `$2`, and so on).
- Before building a query, the service drops any key that isn't one of the entity's columns, even though validation has already removed them.

## Code map

| Path | Responsibility |
| --- | --- |
| `backend/src/index.ts` | Startup and shutdown |
| `backend/src/server.ts` | The Express app: middleware and route mounting |
| `backend/src/types/entity.ts` | The entity definition format (`IEntity`) |
| `backend/src/api/crud/entity/` | Entity definitions |
| `backend/src/common/constants/entity-list.ts` | Registered entities |
| `backend/src/api/crud/helpers/entity-utils.ts` | Primary key helpers and startup checks |
| `backend/src/api/crud/helpers/generate-table-defination.ts` | DDL for tables and indexes |
| `backend/src/api/crud/helpers/sync-entity-tables.ts` | Runs the DDL at startup |
| `backend/src/api/crud/helpers/generate-crud-schema.ts` | Zod schemas for create, update, filters and rows |
| `backend/src/api/crud/crud-model.ts` | Groups each entity's schemas, plus the `:id` schema |
| `backend/src/api/crud/helpers/generate-crud-routes.ts` | Express routes |
| `backend/src/api/crud/helpers/generate-crud-paths.ts` | OpenAPI paths |
| `backend/src/api/crud/crud-service.ts` | SQL for each operation |
| `backend/src/api-docs/` | The OpenAPI document and Swagger UI |
| `backend/src/api/mcp/` | The MCP server: tools, schema adapter and the `/mcp` route |
| `backend/src/common/` | Environment config, logger, database pool, SQL helpers, middleware |
| `frontend/app/admin/` | Admin pages: dashboard, create and list pages per entity, entity viewer and designer |
| `frontend/server/entity/` | Server actions that call the API |
| `frontend/components/admin/` | The form builder and the data table |
| `frontend/lib/store/` | The admin panel's copy of the entity definitions |

## Admin panel

The admin panel is a Next.js App Router app. Its pages are client components that load and save data through the server actions in [`frontend/server/entity/`](../frontend/server/entity/), which call the API with axios at `NEXT_PUBLIC_API_URL`. The browser never calls the API itself.

- `/admin/<table>/create` renders a form from the entity's fields ([`form-builder.tsx`](../frontend/components/admin/form/form-builder.tsx)) and checks it with Zod before sending it.
- `/admin/<table>/list` renders a data table ([`components/admin/datas/`](../frontend/components/admin/datas/)) with sorting, filtering, column visibility, editing and deleting.
- `/admin/entity/manage-entity-defination` shows the registered definitions, and `/admin/create-entity-defination` builds a new definition and copies its code.

## Known limitations

These are tracked on the [roadmap](../ROADMAP.md):

- Each definition is duplicated between the two apps ([#2](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/2)).
- List endpoints have no pagination or sorting ([#3](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/3)).
- Relations aren't created ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)), and changed definitions aren't migrated ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)).
- There's no authentication ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)).
