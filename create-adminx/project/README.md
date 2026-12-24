# {{projectName}}

Built with [AdminX](https://github.com/Dilli-Raj-Timalsina/AdminX) {{adminxVersion}}: define your data model once and get Postgres tables, a validated REST API, OpenAPI docs, an admin panel and tools for AI agents.

## Quick start

You need Node.js 22 or later, and Docker for the database. To use a Postgres database of your own instead, point `DATABASE_URL` in `.env` at it and skip `db:up`.

```sh
{{run}} db:up    # Postgres 17 on localhost:5433
{{run}} dev      # AdminX on http://localhost:8080, restarting when you change a definition
```

| Open | URL |
| --- | --- |
| Admin panel | http://localhost:8080/admin |
| REST API | http://localhost:8080/api/products |
| Swagger UI | http://localhost:8080/api-docs |
| MCP endpoint, for AI agents | http://localhost:8080/mcp |
| API summary for language models | http://localhost:8080/llms.txt |
| Health check | http://localhost:8080/health-check |

## Define your models

Each model is an entity in `entities/`. Write it in TypeScript with `defineEntity`, as in the example `entities/products.ts`, and list it in `entities` in `adminx.config.ts`. Or write it as a [JSON file]({{docsUrl}}/entities.md#in-a-json-file) such as `entities/customers.json`, which needs no import. AdminX creates the table, the endpoints, the API docs, the admin pages and the MCP tools for it, and `{{run}} check` finds the mistakes in a definition.

When you change an entity whose table exists already, run `{{run}} db:migrate`. It shows what would change in the table and asks before it does it, and your rows keep their values. The [migrations guide]({{docsUrl}}/migrations.md) has the details.

The [entity reference]({{docsUrl}}/entities.md) covers every option, column type and validation rule. Coding agents such as Claude Code read [AGENTS.md](AGENTS.md).

An AI agent can also add entities through AdminX's [builder]({{docsUrl}}/builder.md), which shows you what would change and asks you before it writes anything. In Claude Code, run `claude mcp add adminx-builder -- npx adminx mcp` in this folder.

## Scripts

| Command | Does |
| --- | --- |
| `{{run}} dev` | Run AdminX, and restart it when files change |
| `{{run}} start` | Run AdminX |
| `{{run}} check` | Check the entity definitions, without a database, then type-check |
| `{{run}} docs` | Write static API docs into `api-docs/`: Swagger UI, `openapi.json` and a Markdown reference |
| `{{run}} db:up` / `{{run}} db:down` | Start or stop the database |
| `{{run}} db:migrate` | Change the tables to match the entities, after you confirm |
| `{{run}} db:reset` | Delete the database's data and start fresh |

## Use it in an Express app

`adminx(config)` is Express middleware, so AdminX can also run inside an app you already have, behind your own authentication:

```ts
import express from "express";
import { adminx } from "adminxjs";
import config from "./adminx.config.js";

const app = express();
app.use("/internal", adminx(config)); // /internal/api, /internal/admin, /internal/api-docs, ...
app.listen(3000);
```

## Documentation

AdminX's guides for this version are on GitHub: {{docsUrl}}. They cover [configuration]({{docsUrl}}/configuration.md), [entities]({{docsUrl}}/entities.md), [migrations]({{docsUrl}}/migrations.md), [the generated API]({{docsUrl}}/api.md), [the CLI]({{docsUrl}}/cli.md) and [the MCP server]({{docsUrl}}/mcp.md).
