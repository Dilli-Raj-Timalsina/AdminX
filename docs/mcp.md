# MCP server

AdminX serves a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) endpoint at `/mcp`. Each entity becomes a set of tools that AI agents can call to read and change its data. Claude Code, Cursor, VS Code and other MCP clients can connect to it.

The tools use the same Zod schemas and the same SQL as the REST API. An agent gets the same validation, the same error messages and the same data as any other client.

This server changes data. To let an agent add or change the entities themselves, use the [builder](builder.md), which runs on your machine and asks you first.

- [Connect a client](#connect-a-client)
- [Tools](#tools)
- [Resources](#resources)
- [Results and errors](#results-and-errors)
- [Configuration](#configuration)
- [Security](#security)
- [How it works](#how-it-works)

## Connect a client

Start AdminX (`npx adminx dev`) and point your client at `http://localhost:8080/mcp`. The endpoint uses the Streamable HTTP transport. The admin panel's **Connect an AI client** page shows the commands and configuration below with your server's address filled in.

**Claude Code**

```sh
claude mcp add --transport http adminx http://localhost:8080/mcp
```

To share the server with everyone working in a project, add it to `.mcp.json` at the project root instead:

```json
{
  "mcpServers": {
    "adminx": { "type": "http", "url": "http://localhost:8080/mcp" }
  }
}
```

**Cursor:** add the server to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "adminx": { "url": "http://localhost:8080/mcp" }
  }
}
```

**VS Code:** add the server to `.vscode/mcp.json`:

```json
{
  "servers": {
    "adminx": { "type": "http", "url": "http://localhost:8080/mcp" }
  }
}
```

**Other clients:** use the URL with the Streamable HTTP transport. A client that can only start local (stdio) servers can reach the endpoint through a stdio-to-HTTP bridge such as [`mcp-remote`](https://www.npmjs.com/package/mcp-remote). To browse the tools by hand, run the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) (`npx @modelcontextprotocol/inspector`) and connect it to the same URL.

Once connected, ask the agent something like *"List the inactive users"* or *"Create a post titled Hello AdminX"*.

## Tools

| Tool | Does |
| --- | --- |
| `describe_entities` | Lists every entity with its fields, their types and rules, what they refer to, its REST path (including the path AdminX is mounted at, such as `/backoffice/api/users`) and its tools |
| `<table>_list` | Lists records, with optional filters, search, sorting and paging |
| `<table>_aggregate` | Counts records, and sums, averages or finds the lowest and highest values of their columns, in groups |
| `<table>_get` | Gets one record by id |
| `<table>_create` | Creates a record |
| `<table>_update` | Changes some fields of a record |
| `<table>_delete` | Deletes a record |

The `users` entity, for example, gets `users_list`, `users_aggregate`, `users_get`, `users_create`, `users_update` and `users_delete`. The OpenAPI document names each REST operation after its tool, as its `operationId`. The server's instructions tell agents to call `describe_entities` first.

Each tool's input schema is generated from the entity, so the agent sees which fields are required, their types, [default values](entities.md#default-values), the allowed values of select fields, the [rules](entities.md#rules) such as `min` and `pattern`, and each field's label and help text before it makes a call. `describe_entities` lists the rules too, as each field's `rules`. A [multi-select](entities.md#multi-select) field takes an array of its options, and `describe_entities` lists its `options` with `multiple: true`. Columns the database fills in, such as generated ids and [timestamps](entities.md#timestamps), are marked `generated` in `describe_entities`, and the create and update tools don't accept timestamps.

Entities that [refer to each other](entities.md#relations) say so in `describe_entities`. A field that holds the id of another record has `references`: the other table, what happens when that record is deleted, and the name to `include` it by. The entity on the other side lists those fields in `referencedBy`:

```json
{ "column": "doctor_id", "references": { "table": "doctors", "onDelete": "restrict", "include": "doctor" } }
```

### `<table>_list`

| Argument | Default | Description |
| --- | --- | --- |
| `where` | none | Conditions on columns that every row must meet. A value matches exactly, such as `{ "is_active": true }`, and `null` matches NULL, in any nullable column. A multi-select is the exception: its value is a list of options, and it matches rows that have all of them. Other JSON columns can only be matched against NULL. An object applies [operators](api.md#filters), such as `{ "price": { "gte": 10, "lt": 20 } }` or `{ "role": { "in": ["admin", "user"] } }`. |
| `search` | none | Text that at least one text column, or the name of a [related record](api.md#related-records), must contain, ignoring case, such as `"ada"`. Only entities with either of them have it. |
| `sort` | none | Columns to sort by, most important first, such as `[{ "column": "created_at", "descending": true }]`. Up to 5. jsonb columns can't be sorted. A related record sorts by its name, as in `[{ "column": "doctor" }]`. |
| `include` | none | [Related records](api.md#related-records) to put into each row, such as `["doctor"]`, so the agent needn't get them one by one. Only entities that refer to others have it. |
| `limit` | 50 | The most rows to return, from 1 to 200. |
| `offset` | 0 | Rows to skip. Pass the previous result's `nextOffset` to get the next page. |

Rows are ordered by the `sort` columns and then by primary key. The result is `{ rows, hasMore }`, plus `nextOffset` when more rows match.

`where` takes the REST API's [filter operators](api.md#filters) (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `contains`, `has` and `null`), and `describe_entities` lists the ones each field takes as its `operators`. Unlike the query string, `where` takes JSON values: numbers and booleans are sent as numbers and booleans, not strings, `in` and `has` take arrays, and `null` takes `true` or `false`. An operator a column doesn't take is a tool error that lists the ones it does, so the agent can correct the call:

```json
{ "where": { "genre": { "in": ["fiction", "science"] }, "price": { "lt": 20 }, "published_on": { "null": false } } }
```

### `<table>_aggregate`

Counts the rows that match `where` and `search`, as `<table>_list` takes them, and summarizes them, optionally in groups. Agents should call it to answer how many, how much, or how something changed over time, instead of listing every row; the server's instructions say so.

```json
{
  "where": { "in_print": true },
  "groupBy": [{ "column": "published_on", "interval": "year" }],
  "avg": ["price"],
  "sort": [{ "by": "avg.price", "descending": true }]
}
```

| Argument | Default | Description |
| --- | --- | --- |
| `where`, `search` | none | As in `<table>_list`. |
| `groupBy` | none | Up to 3 columns, each `{ "column": … }`. A date column can take `"interval"`: `year`, `quarter`, `month`, `week` or `day`. Without it, one group covers every matching row. |
| `sum`, `avg` | none | Numeric columns to add up or average. |
| `min`, `max` | none | Numeric and date columns whose lowest or highest value to report. |
| `sort` | the grouped columns | Up to 5 keys, each `{ "by": …, "descending": … }`, where `by` is `count`, a grouped column, or a function of a column such as `sum.price`. |
| `include` | none | Related records of the grouped columns, to put into each group: `["doctor"]` when grouped by `doctor_id` |
| `limit` | 100 | The most groups to return, up to 1000. |
| `timeZone` | the database's | An IANA time zone, such as `"Asia/Kathmandu"`, in which the date periods of `timestamptz` columns begin and end. An unknown one is an error. Only entities with date columns have it. |

The result is `{ groups, hasMore }`. Each group has `group`, the grouped columns and their values (a period is its first day, such as `"2026-12-01"`), `count`, and `sum`, `avg`, `min` and `max` when asked for. [Aggregating](api.md#aggregating) in the API guide has the details.

### `<table>_create`

The arguments are the record's fields, named by column, as in a REST `POST` body. Postgres generates uuid and integer ids, so leave them out. The result is the stored record.

### `<table>_update`

```json
{ "id": "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b", "changes": { "is_active": false } }
```

`changes` holds only the fields to change, and at least one. The primary key can't change. The result is the updated record.

### `<table>_get` and `<table>_delete`

Both take `{ "id": … }`, checked against the primary key's type. `<table>_get` also takes `include`, as the list does. `<table>_delete` returns `{ "id": …, "deleted": true }`, and its description says what deleting does to the records that refer to this one, such as "The appointments that belong to it are deleted too."

### Annotations

Each tool declares MCP annotations, hints that clients use to decide when to ask before running a tool. `describe_entities`, `<table>_list`, `<table>_aggregate` and `<table>_get` are read-only. `<table>_update` and `<table>_delete` are marked destructive, so a client can ask for confirmation before running them.

## Resources

Besides tools, the server offers [resources](https://modelcontextprotocol.io/specification/latest/server/resources): documents an agent reads without calling a tool, such as when it writes code that calls the API or plans a change to the data model.

| URI | Contents |
| --- | --- |
| `adminx://openapi.json` | The REST API's OpenAPI document, the same one the docs serve at `/api-docs/openapi.json`, with the same server URL. Its `operationId`s are the tool names. It's left out when the docs are turned off (`docs: false`). |
| `adminx://entities/{table}` | One entity's whole definition, such as `adminx://entities/users`, with the defaults `defineEntity` fills in. It's the JSON the admin panel reads, so functions such as `saveOptions.validate` are left out. |

`resources/list` lists the OpenAPI document and one resource per entity, and the `{table}` variable completes to the table names. Asking for a table that doesn't exist is an error that lists the tables there are. Both are JSON (`application/json`), and the server's instructions mention them.

`describe_entities` remains the quick way to learn the data model: it reports what calling the tools needs. The entity resources have everything else, such as indexes, input types and display options.

## Results and errors

A successful call returns the result as structured content, and as JSON text for clients that only read text.

A failed call returns a tool error whose text says what went wrong, so the agent can correct its input and try again:

| Problem | Error text |
| --- | --- |
| A field fails validation | `Input validation error: Invalid arguments for tool users_create: role: Invalid enum value. Expected 'admin' \| 'user' \| 'guest', received 'owner'` |
| An argument isn't a column | `… changes: Unrecognized key(s) in object: 'id'` |
| A unique value is taken | `Key (email)=(ada@example.com) already exists.` |
| No record has the id | `Record not found` |
| A field refers to a record that doesn't exist | `doctor_id: No doctor has the id "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b"` |
| Other records refer to the one to delete | `Can't delete this doctor: appointments still refer to it. Change or delete those first.` |

MCP tools reject unknown fields. REST `POST` and `PATCH` bodies drop them instead. An agent that misspells a field gets an error instead of a silently ignored value.

## Configuration

Set these in `adminx.config.ts` ([all options](configuration.md#options)):

| Option | Default | Description |
| --- | --- | --- |
| `mcp` | on | `false` turns the endpoint off. |
| `mcp.path` | `"/mcp"` | Where the endpoint is served, under the path AdminX is mounted at. |
| `mcp.allowedHosts` | the `MCP_ALLOWED_HOSTS` variable, or `localhost`, `127.0.0.1` and `[::1]` | Hostnames the endpoint answers to. Requests whose `Host` header names any other host get 403, and so do browser requests whose `Origin` names one. |

When AdminX is reached under another name, such as a LAN address, a Docker service name or a public domain, add that name:

```ts
export default defineConfig({
  entities: [products],
  mcp: { allowedHosts: ["localhost", "127.0.0.1", "[::1]", "admin.example.com"] },
});
```

or, without changing the config, `MCP_ALLOWED_HOSTS="localhost,127.0.0.1,[::1],admin.example.com"`.

Request bodies are limited to 100 KB, as for the REST API. In the standalone server, the rate limit covers `/mcp` too.

## Security

> [!WARNING]
> Like the REST API, the MCP endpoint has no authentication yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach it can read, change and delete every record. Keep AdminX on localhost or a private network, put your own authentication in front of it, or set `mcp: false`.

- **DNS rebinding:** a web page can make the browser send requests to `localhost` under the page's own hostname. `/mcp` refuses requests whose `Host` header isn't one of the allowed hosts, and browser requests from other origins.
- **Validation:** tool arguments go through the entity's Zod schemas before any SQL runs, and values are bound as parameters, as described in [Keeping SQL safe](architecture.md#keeping-sql-safe).
- **Confirmation:** destructive tools are annotated so that clients ask before running them, but whether a client asks depends on its settings.

## How it works

[`packages/adminx/src/mcp/`](../packages/adminx/src/mcp/) holds the server, built on the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) v2:

| File | Responsibility |
| --- | --- |
| [`server.ts`](../packages/adminx/src/mcp/server.ts) | Defines the tools for each entity, which call `CrudService`, and the resources |
| [`tool-schema.ts`](../packages/adminx/src/mcp/tool-schema.ts) | Adapts the entity's Zod schemas for the SDK: Zod validates the arguments, and the JSON Schema comes from the same conversion as the OpenAPI docs |
| [`handler.ts`](../packages/adminx/src/mcp/handler.ts) | Serves the endpoint, with Host and Origin validation in front of the SDK's HTTP handler. It reads the request body itself, or uses the one your app's JSON parser already read. |

The endpoint is stateless: every request gets a fresh server, so it needs no sessions and scales like the REST API. It speaks the 2026-07-28 protocol and serves clients on the 2025 protocol through the SDK's stateless fallback.

New entities get their tools automatically: add an entity to the config and restart AdminX (`adminx dev` restarts on save). Clients may need to reconnect to see the new tools.
