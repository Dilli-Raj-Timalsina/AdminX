# CLI

The `adminxjs` package installs a command named `adminx` (and `adminxjs`, so `npx adminxjs` works before it's installed). Run it from your project's folder:

```sh
npx adminx <command> [options]
```

With pnpm, Yarn or Bun, use `pnpm adminx`, `yarn adminx` or `bunx adminx`.

Every command except `init` loads `adminx.config.ts` from the current folder (or `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`), after loading `.env` if there is one. TypeScript config and entity files need no build step.

## Commands

### `adminx init`

Sets AdminX up in the current folder:

- `adminx.config.ts`, which lists the entities and sets the titles. It also serves any [JSON definitions](entities.md#in-a-json-file) you add to `entities/`
- `entities/products.ts`, an example entity to edit or replace
- `.env` with a `DATABASE_URL` line, or that line added to an existing `.env` that has none

It doesn't overwrite existing files unless you pass `--force`. If the folder has a `.gitignore` that doesn't list `.env`, it says so, so the database password doesn't get committed. `--js` writes `adminx.config.mjs` and `entities/products.mjs` instead.

### `adminx dev`

Runs the server, and restarts it when a `.ts`, `.js`, `.json` or `.env` file in the folder changes. It ignores `node_modules`, `dist`, `.git` and other build folders. Use it while you write entity definitions. `NODE_ENV` is `development` unless it's set.

### `adminx start`

Runs the server: it creates any missing tables, prints the URL of each part, and serves until it gets `SIGINT` or `SIGTERM`, when it closes the database pool and exits. If the database is unreachable it exits with an error instead.

| Option | Default |
| --- | --- |
| `-p, --port <port>` | `server.port` in the config, the `PORT` variable, or 8080 |
| `-H, --host <host>` | `server.host` in the config, the `HOST` variable, or `localhost`. Use `0.0.0.0` to accept connections from other machines or from outside a container. |

`dev` takes the same options. [Configuration](configuration.md#the-standalone-server) describes what the server adds around AdminX: security headers, a rate limit and CORS.

### `adminx check`

Loads the config and [checks every entity definition](entities.md#checks) without connecting to a database, then lists the entities and where each part will be served. If a definition has mistakes, it lists all of them, each with its place and how to fix it, and exits with an error, which makes it a quick check for CI and for coding agents.

### `adminx mcp`

Runs the [builder](builder.md), an MCP server that lets an AI agent add and change entities. Your MCP client starts it and talks to it over standard input and output, so you add it to the client rather than run it yourself:

```sh
claude mcp add adminx-builder -- npx adminx mcp
```

It asks you, through the client, before it writes a definition. `--yes` turns that question off.

### `adminx generate openapi`

Writes the OpenAPI 3.0 document to `openapi.json`, or to the file `--out` names. `--out -` prints it. Feed it to a client generator, such as `openapi-typescript` or `openapi-generator`.

### `adminx generate docs`

Writes a static API docs site to `api-docs/`, or to the folder `--out` names:

| File | Contains |
| --- | --- |
| `index.html` | Swagger UI, with the document built in, so it works opened from disk or from any static host |
| `openapi.json` | The OpenAPI document |
| `README.md` | A Markdown reference: every entity's endpoints, fields, list parameters, a `curl` example and its MCP tools |
| Swagger UI's script, styles and license | What `index.html` needs |

Commit it, publish it with your project's docs, or regenerate it in CI.

### `adminx generate sql`

Prints the `CREATE TABLE` and `CREATE INDEX` statements for every entity, or writes them to the file `--out` names. Use them to start a migration in your own migration tool, and set `syncTables: false` so AdminX doesn't create the tables itself.

## Options for every command

| Option | Does |
| --- | --- |
| `-c, --config <file>` | Load this config file instead of looking for `adminx.config.*` |
| `--env-file <file>` | Load environment variables from this file instead of `.env` |
| `-h, --help` | Show the help |
| `-v, --version` | Show the version |
