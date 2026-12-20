# {{projectName}}

Built with [AdminX](https://github.com/Dilli-Raj-Timalsina/AdminX) {{adminxVersion}}: define your data model once and get Postgres tables, a validated REST API, OpenAPI docs, an admin panel and tools for AI agents.

## Quick start

You need Node.js 22 or later (24 recommended, see [`.nvmrc`](.nvmrc)), pnpm (`corepack enable` provides the pinned version) and Docker.

```sh
pnpm install          # if create-adminx didn't already
pnpm db:up            # Postgres 17 on localhost:5433
pnpm dev              # API and admin panel together
```

`backend/.env` holds the settings; its defaults match `docker-compose.yml`. To use your own Postgres, point the `DB_*` variables at it. To move the database off port 5433, set `ADMINX_DB_PORT` and `DB_PORT`.

| Open | URL |
| --- | --- |
| Admin panel | http://localhost:3000/admin |
| REST API | http://localhost:8080/api/users |
| Swagger UI | http://localhost:8080/api-docs |
| MCP endpoint, for AI agents | http://localhost:8080/mcp |
| Health check | http://localhost:8080/health-check |

## Define your models

Each model is a TypeScript object in [`entities/`](entities/). Add a file such as `entities/product-entity.ts`, register it in `entityList` in [`entities/index.ts`](entities/index.ts), and restart: AdminX creates the table, the endpoints, the OpenAPI docs, the admin pages and the MCP tools. The example entities show the format, and [docs/entities.md](docs/entities.md) covers every option.

With Claude Code, `/add-entity products with a name, a price and a stock count` does it end to end. Other coding agents read [AGENTS.md](AGENTS.md).

## Scripts

| Command | Does |
| --- | --- |
| `pnpm dev` | Run the API (with reload) and the admin panel together |
| `pnpm dev:backend` / `pnpm dev:frontend` | Run one of them |
| `pnpm check` | Lint, typecheck, test and build everything |
| `pnpm db:up` / `pnpm db:down` | Start or stop the database |
| `pnpm db:reset` | Delete the database's data and start fresh |

## Documentation

The [`docs/`](docs/) folder has the guides for this version: entities, the generated API, the MCP server, configuration and architecture. They're also on GitHub: {{docsUrl}}.
