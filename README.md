# AdminX

**Define your data model once. Get Postgres tables, a validated REST API, OpenAPI docs, an admin panel and tools for AI agents.**

[![npm](https://img.shields.io/npm/v/adminxjs?logo=npm)](https://www.npmjs.com/package/adminxjs)
[![CI](https://github.com/Dilli-Raj-Timalsina/AdminX/actions/workflows/ci.yml/badge.svg)](https://github.com/Dilli-Raj-Timalsina/AdminX/actions/workflows/ci.yml)
[![npm: create-adminx](https://img.shields.io/npm/v/create-adminx?label=npm%20create%20adminx&logo=npm)](https://www.npmjs.com/package/create-adminx)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=nodedotjs&logoColor=white)](.nvmrc)
[![PostgreSQL 13+](https://img.shields.io/badge/postgres-13%2B-4169E1?logo=postgresql&logoColor=white)](docs/configuration.md#database)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

AdminX is an npm package for Node.js and Postgres. Describe each entity in TypeScript or JSON (its columns, validation rules and form inputs), install AdminX in your project, and it:

- creates the Postgres table, with its primary key, constraints and indexes
- serves list, aggregate, get, create, update and delete endpoints, validated with Zod and backed by parameterized SQL
- documents every endpoint in OpenAPI, browsable in Swagger UI, and as Markdown with `adminx generate docs`
- serves an admin panel with a dashboard, tables and forms for each entity
- gives AI agents tools for every entity over [MCP](docs/mcp.md), with the same validation as the API

Run it as a server with one command, or mount it in the Express app you already have.

![The AdminX admin panel listing users](docs/images/admin-panel.png)

> [!NOTE]
> AdminX is in early development. The entity format and the API may change before 1.0. See the [roadmap](ROADMAP.md) for what's coming.

## Quick start

You need Node.js 22 or later and a Postgres database.

Start a new project with [create-adminx](https://www.npmjs.com/package/create-adminx) ([source](create-adminx/)). It writes the config, an example entity, a Docker Compose database and an `AGENTS.md` for coding agents, then installs `adminxjs`:

```sh
npm create adminx@latest my-app        # or: pnpm create adminx my-app
cd my-app
npm run db:up                          # Postgres 17 on localhost:5433, with Docker
npm run dev                            # http://localhost:8080/admin
```

Or add AdminX to a project you already have:

```sh
npm install adminxjs
npx adminxjs init
```

`init` writes `adminx.config.ts`, an example entity in `entities/products.ts`, and a `.env` with a `DATABASE_URL` to point at your database. No database yet? Start one with Docker:

```sh
docker run -d --name adminx-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17
```

Then start AdminX. It creates the tables on startup and restarts when you change a definition:

```sh
npx adminx dev
```

| Open | URL |
| --- | --- |
| Admin panel | http://localhost:8080/admin |
| REST API | http://localhost:8080/api/products |
| Swagger UI | http://localhost:8080/api-docs |
| MCP endpoint, for AI agents | http://localhost:8080/mcp |
| API summary for language models | http://localhost:8080/llms.txt |
| Health check | http://localhost:8080/health-check |

pnpm, Yarn and Bun work the same way, such as `pnpm add adminxjs` and then `pnpm adminx init`.

## Add it to an Express app

`adminx()` returns Express middleware. Mount it at the root or under any path; your own routes keep working.

```ts
import express from "express";
import { adminx } from "adminxjs";
import config from "./adminx.config.js";

const app = express();
app.use("/internal", adminx(config)); // /internal/api, /internal/admin, /internal/api-docs, ...
app.listen(3000);
```

It works with Express 4 and 5, from ESM or CommonJS. Pass your app's own `pg` pool as `database` to share connections, put your authentication middleware in front of it, and turn off the parts you don't want. The [configuration reference](docs/configuration.md) lists every option.

## Define an entity

An entity is a TypeScript object. `defineEntity` fills in what follows from the rest: table and column names in snake_case, labels, form inputs and a generated `id` primary key. This one becomes a `products` table and the endpoints under `/api/products`:

```ts
import { defineEntity } from "adminxjs";

export const products = defineEntity({
  key: "products",
  dbConfig: { timestamps: true }, // adds created_at and updated_at
  fields: [
    {
      key: "name",
      dbConfig: { type: "varchar", unique: true },
      inputOptions: { required: true },
      saveOptions: { trim: true },
    },
    { key: "price", dbConfig: { type: "float" }, saveOptions: { min: 0 } },
    { key: "inStock", dbConfig: { type: "boolean" } }, // the in_stock column, labelled "In stock"
  ],
});
```

Add it to the `entities` array in `adminx.config.ts`:

```ts
import { defineConfig } from "adminxjs";
import { products } from "./entities/products.js";

export default defineConfig({
  entities: [products],
  admin: { title: "Shop admin" },
});
```

The same definition works as a JSON file, which tools and AI agents can write without touching your code. Save it in `entities/`, and add the folder to the list once, as `entities: [products, "./entities"]`:

```json
{
  "$schema": "../node_modules/adminxjs/entity.schema.json",
  "key": "customers",
  "fields": [
    { "key": "name", "dbConfig": { "type": "varchar" }, "inputOptions": { "required": true } },
    { "key": "email", "dbConfig": { "type": "varchar", "unique": true }, "saveOptions": { "format": "email" } }
  ]
}
```

`npx adminx check` finds every mistake in a definition and says how to fix it. The [entity reference](docs/entities.md) covers every option, column type and validation rule.

## What you get

| Method | Endpoint | Does |
| --- | --- | --- |
| `GET` | `/api/products` | List records a page at a time, with filters, sorting and search, such as `?in_stock=true&price[lte]=50&sort=-price` |
| `GET` | `/api/products/aggregate` | Count, sum and average records in groups, such as `?groupBy=category&sum=price` or `?groupBy=created_at:month` |
| `GET` | `/api/products/:id` | Get one record |
| `POST` | `/api/products` | Create a record (201) |
| `PATCH` | `/api/products/:id` | Update some fields |
| `DELETE` | `/api/products/:id` | Delete a record |

```sh
curl -X POST http://localhost:8080/api/products \
  -H 'Content-Type: application/json' \
  -d '{"name": "Desk", "price": 120, "in_stock": true}'
```

```json
{
  "success": true,
  "message": "Record created",
  "responseObject": { "id": "5b0d4c1e-…", "name": "Desk", "price": 120, "in_stock": true },
  "statusCode": 201
}
```

![Swagger UI showing the endpoints generated for each entity](docs/images/swagger-ui.png)

Invalid input gets a 400 that names every problem, duplicates of unique values get a 409, and unknown ids get a 404. The [API guide](docs/api.md) has the details.

The server that `adminx dev` and `adminx start` run also sets Helmet security headers, limits the request rate and, if you configure it, allows CORS. A health check reports whether the database answers.

## The CLI

| Command | Does |
| --- | --- |
| `adminx init` | Write `adminx.config.ts`, an example entity and `.env` |
| `adminx dev` | Run the server, and restart it when a file changes |
| `adminx start` | Run the server, for production |
| `adminx check` | Find every mistake in the entity definitions, without a database |
| `adminx generate openapi` | Write the OpenAPI document to `openapi.json`, for client generators |
| `adminx generate docs` | Write a static API docs site to `api-docs/`: Swagger UI and a Markdown reference |
| `adminx generate sql` | Print the `CREATE TABLE` statements, for your migration tool |
| `adminx mcp` | Run an MCP server that lets an AI agent add and change entities, with your approval |

Run `adminx --help` for the options, or read the [CLI reference](docs/cli.md).

## Use it with AI agents

**Let an agent operate your data.** Every entity gets MCP tools (`products_list`, `products_aggregate`, `products_get`, `products_create`, `products_update`, `products_delete`), plus `describe_entities`. Connect Claude Code, Cursor, VS Code or any MCP client. The admin panel's **Connect an AI client** page shows the commands for your server:

```sh
claude mcp add --transport http adminx http://localhost:8080/mcp
```

Then ask it to *"list the products that are out of stock"* or *"how many products did we add each month this year?"*. Tool calls are validated exactly like API requests, and invalid input comes back as an error the agent can correct. See the [MCP guide](docs/mcp.md).

**Let an agent read your API.** `/llms.txt` summarizes the API in Markdown for language models ([llms.txt](https://llmstxt.org)): every entity, its fields, filters and tools. Each operation's `operationId` in the OpenAPI document is its MCP tool's name, such as `products_list`, so generated clients and agents name operations alike.

**Let an agent build your API.** Connect the builder, and ask for *"patients, doctors and appointments for a small clinic"*:

```sh
claude mcp add adminx-builder -- npx adminx mcp
```

The agent previews the files, the SQL and the API it would add, AdminX asks you to approve them, and `adminx dev` serves them right away. The [builder guide](docs/builder.md) covers other clients and how the approval works.

Coding agents can write definitions themselves too. An entity can be one [JSON file](docs/entities.md#in-a-json-file) with a published JSON Schema, and `adminx check` answers mistakes with what to write instead, so coding agents get definitions right without guessing. In this repository, [`AGENTS.md`](AGENTS.md) tells them how, and in Claude Code one command adds an entity end to end:

```text
/add-entity tasks with a title, a status (todo, doing or done) and a due date
```

[AdminX and AI agents](docs/ai.md) explains the direction and what's next.

## Documentation

- [Entity definitions](docs/entities.md): options, column types, validation, indexes
- [Configuration](docs/configuration.md): `adminx.config.ts`, environment variables, mounting, security
- [CLI](docs/cli.md): every command and option
- [Generated API](docs/api.md): endpoints, filters, aggregates, responses, errors
- [MCP server](docs/mcp.md): connect AI agents, tools, results and security
- [Builder MCP server](docs/builder.md): let AI agents add and change entities, with your approval
- [AdminX and AI agents](docs/ai.md): what agents can do today, principles and roadmap
- [Architecture](docs/architecture.md): how the pieces fit together

<!-- not-on-npm -->
## Develop AdminX

This repository is a pnpm workspace. To work on AdminX itself:

```sh
git clone https://github.com/Dilli-Raj-Timalsina/AdminX.git
cd AdminX
pnpm install
cp playground/.env.example playground/.env   # defaults match docker-compose.yml
pnpm db:up                                   # Postgres 17 on localhost:5433
pnpm dev                                     # the playground API on :8080, the admin panel with hot reload on :3000
```

```text
packages/adminx/      the adminxjs package: middleware, CLI, SQL, schemas, OpenAPI, MCP
packages/admin-ui/    the admin panel, a Vite and React app that is built into adminxjs
playground/           an example project that uses adminxjs, with sample entities
create-adminx/        npm create adminx: creates a new project that uses adminxjs
docs/                 documentation
AGENTS.md             instructions for AI coding agents
```

`pnpm check` lints, typechecks, tests and builds everything, as CI does. The [contributing guide](CONTRIBUTING.md) explains the rest, and the [library guide](packages/adminx/GUIDE.md) and [admin panel guide](packages/admin-ui/README.md) walk through the code file by file.

<!-- /not-on-npm -->

## Roadmap

Next up: relations, migrations and authentication. On the AI side: generating entities from a description in the admin panel, and authenticated MCP. The [roadmap](ROADMAP.md) lists everything by milestone.

## Contributing

Contributions are welcome, from bug reports to features. Read the [contributing guide](CONTRIBUTING.md) to get set up, and look for [good first issues](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/good%20first%20issue) if you're new. Please follow the [code of conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in the [security policy](SECURITY.md).

## License

[MIT](LICENSE) © Dilli Raj Timalsina
