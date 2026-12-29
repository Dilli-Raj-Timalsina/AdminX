# CLI

The `adminxjs` package installs a command named `adminx` (and `adminxjs`, so `npx adminxjs` works before it's installed). Run it from your project's folder:

```sh
npx adminx <command> [options]
```

With pnpm, Yarn or Bun, use `pnpm adminx`, `yarn adminx` or `bunx adminx`.

Every command except `init` loads `adminx.config.ts` from the current folder (or `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`), after loading `.env` if there is one. `pull` also works without a config, and writes one. TypeScript config and entity files need no build step.

## Commands

### `adminx init`

Sets AdminX up in the current folder:

- `adminx.config.ts`, which lists the entities and sets the titles. It also serves any [JSON definitions](entities.md#in-a-json-file) you add to `entities/`
- `entities/products.ts`, an example entity to edit or replace
- `.env` with a `DATABASE_URL` line, or that line added to an existing `.env` that has none

It doesn't overwrite existing files unless you pass `--force`. If the folder has a `.gitignore` that doesn't list `.env`, it says so, so the database password doesn't get committed. `--js` writes `adminx.config.mjs` and `entities/products.mjs` instead.

### `adminx pull [table...]`

Writes an entity definition for each table that the database has and the project doesn't, or only for the tables you name:

```sh
npx adminx pull
npx adminx pull customers orders
```

It only reads the database. The definitions are JSON files in the folder that the config's `entities` list, and it never overwrites one. Without a config, it uses `entities/` and writes `adminx.config.ts` too, with `syncTables: false`. It lists what it left out of a definition, such as columns that look like secrets, and which tables it skipped, with the reason.

| Option | Does |
| --- | --- |
| `--dry-run` | Prints the definitions, and writes nothing |
| `--js` | Writes `adminx.config.mjs` instead of `adminx.config.ts`, when there's no config yet |

It exits with 1 when a table you named isn't there or can't be pulled. [Use a database you already have](existing-database.md) says what becomes of each type, key and index, and what to do before you let others in.

### `adminx dev`

Runs the server, and restarts it when a `.ts`, `.js`, `.json` or `.env` file in the folder changes. It ignores `node_modules`, `dist`, `.git` and other build folders. Use it while you write entity definitions. `NODE_ENV` is `development` unless it's set.

### `adminx start`

Runs the server: it creates any missing tables, prints the URL of each part, and serves until it gets `SIGINT` or `SIGTERM`, when it closes the database pool and exits. If the database is unreachable it exits with an error instead.

| Option | Default |
| --- | --- |
| `-p, --port <port>` | `server.port` in the config, the `PORT` variable, or 8080 |
| `-H, --host <host>` | `server.host` in the config, the `HOST` variable, or `localhost`. Use `0.0.0.0` to accept connections from other machines or from outside a container. |

`dev` takes the same options. [Configuration](configuration.md#the-standalone-server) describes what the server adds around AdminX: security headers, a rate limit and CORS.

### `adminx migrate`

Changes the tables in the database to match the entity definitions. It compares the tables of all entities, shows what would change, with the SQL, and asks before it applies it:

```sh
npx adminx migrate
```

| Option | Does |
| --- | --- |
| `--dry-run` | Prints the SQL and changes nothing |
| `-o, --out <file>` | Writes the SQL to this file, for another migration tool, and changes nothing |
| `--rename <table.old=new>` | Renames a column and keeps its values |
| `--fill <table.column=value>` | Gives this value to the rows without one, in a column that's new or becomes required |
| `--drop <table.column>` | Deletes a column and its values |
| `--yes` | Applies the changes without asking, for deployments and agents |

`--rename`, `--fill` and `--drop` can be repeated. The command exits with 0 when the tables match the definitions in the end, and with 1 when it changed nothing: because a change needs one of these options first, because you said no, or because there was no terminal to ask on. With `--dry-run` or `--out` it exits with 0 when the SQL is written, and prints everything else to standard error.

[Migrations](migrations.md) has examples, and says what each change in a definition does to the table.

### `adminx check`

Loads the config and [checks every entity definition](entities.md#checks) without connecting to a database, then lists the entities and where each part will be served. If a definition has mistakes, it lists all of them, each with its place and how to fix it, and exits with an error, which makes it a quick check for CI and for coding agents.

It warns, without an error, about a required field that's `hidden` or `readOnly` and has no `default`. The admin panel's create form leaves such a field out, so only API clients can create records.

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

Prints the `CREATE TABLE` and `CREATE INDEX` statements for every entity, or writes them to the file `--out` names. Use them to set up a new database with your own migration tool, and set `syncTables: false` so AdminX doesn't create the tables itself. For a database that has tables already, [`adminx migrate --out`](migrations.md#with-another-migration-tool) writes the SQL that changes them.

## Options for every command

| Option | Does |
| --- | --- |
| `-c, --config <file>` | Load this config file instead of looking for `adminx.config.*` |
| `--env-file <file>` | Load environment variables from this file instead of `.env` |
| `-h, --help` | Show the help |
| `-v, --version` | Show the version |
